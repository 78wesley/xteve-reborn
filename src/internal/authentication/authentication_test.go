package authentication

import (
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func TestCreateDefaultUserAndAuthenticate(t *testing.T) {
	dir := t.TempDir()
	if err := Init(filepath.Join(dir, "config"), 60); err != nil {
		t.Fatalf("Init() error = %v", err)
	}

	if err := CreateDefaultUser("admin", "correct horse battery staple"); err != nil {
		t.Fatalf("CreateDefaultUser() error = %v", err)
	}

	token, err := UserAuthentication("admin", "correct horse battery staple")
	if err != nil {
		t.Fatalf("UserAuthentication() with correct credentials error = %v", err)
	}
	if token == "" {
		t.Fatal("UserAuthentication() returned an empty token for valid credentials")
	}

	if _, err := UserAuthentication("admin", "wrong password"); err == nil {
		t.Fatal("UserAuthentication() should fail with the wrong password")
	}

	if _, err := UserAuthentication("nobody", "correct horse battery staple"); err == nil {
		t.Fatal("UserAuthentication() should fail for an unknown username")
	}

	newToken, err := CheckTheValidityOfTheToken(token)
	if err != nil {
		t.Fatalf("CheckTheValidityOfTheToken() error = %v", err)
	}
	if newToken == "" {
		t.Fatal("CheckTheValidityOfTheToken() returned an empty token")
	}

	userID, err := GetUserID(newToken)
	if err != nil {
		t.Fatalf("GetUserID() error = %v", err)
	}
	if userID == "" {
		t.Fatal("GetUserID() returned an empty user id")
	}
}

func TestHashSecretUsesSaltAndIsDeterministic(t *testing.T) {
	a := hashSecret("same-password", "salt-one")
	b := hashSecret("same-password", "salt-two")
	if a == b {
		t.Fatal("hashSecret() produced identical output for two different salts - the salt isn't being used")
	}

	c := hashSecret("same-password", "salt-one")
	if a != c {
		t.Fatal("hashSecret() is not deterministic for the same secret+salt pair")
	}
}

// newTestSession logs a fresh user in and returns the token.
func newTestSession(t *testing.T) string {
	t.Helper()

	data = make(map[string]interface{})
	tokens = make(map[string]interface{})

	if err := Init(filepath.Join(t.TempDir(), "config"), 60); err != nil {
		t.Fatalf("Init() error = %v", err)
	}
	if err := CreateDefaultUser("admin", "secret"); err != nil {
		t.Fatalf("CreateDefaultUser() error = %v", err)
	}
	token, err := UserAuthentication("admin", "secret")
	if err != nil {
		t.Fatalf("UserAuthentication() error = %v", err)
	}
	return token
}

func tokenExpiry(token string) time.Time {
	return tokens[token].(map[string]interface{})["expires"].(time.Time)
}

// The web UI's log poll and a click can send the same token at once. Both
// must be accepted, or the slower one logs the user out.
func TestRotatedTokenSurvivesOverlappingRequest(t *testing.T) {
	token := newTestSession(t)

	first, err := CheckTheValidityOfTheToken(token)
	if err != nil {
		t.Fatalf("first request error = %v", err)
	}
	graceEnd := tokenExpiry(token)
	if left := time.Until(graceEnd); left > rotatedTokenGrace {
		t.Fatalf("replaced token is valid for another %v, want at most %v", left, rotatedTokenGrace)
	}

	second, err := CheckTheValidityOfTheToken(token)
	if err != nil {
		t.Fatalf("overlapping request with the same token error = %v", err)
	}
	if !tokenExpiry(token).Equal(graceEnd) {
		t.Fatal("reusing a replaced token extended its lifetime")
	}

	for _, newToken := range []string{first, second} {
		if _, err := CheckTheValidityOfTheToken(newToken); err != nil {
			t.Fatalf("token handed out to an overlapping request error = %v", err)
		}
	}
}

func TestExpiredTokenIsRejectedAndRemoved(t *testing.T) {
	token := newTestSession(t)
	if _, err := CheckTheValidityOfTheToken(token); err != nil {
		t.Fatalf("CheckTheValidityOfTheToken() error = %v", err)
	}

	tokens[token].(map[string]interface{})["expires"] = time.Now().Add(-time.Second)
	if _, err := CheckTheValidityOfTheToken(token); err == nil {
		t.Fatal("a replaced token was accepted after its grace period")
	}

	if _, err := UserAuthentication("admin", "secret"); err != nil {
		t.Fatalf("UserAuthentication() error = %v", err)
	}
	if _, ok := tokens[token]; ok {
		t.Fatal("expired token was not removed from memory")
	}
}

// Fails under -race (or with a fatal concurrent map write) without tokensLock.
func TestTokensConcurrentAccess(t *testing.T) {
	token := newTestSession(t)

	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for n := 0; n < 50; n++ {
				newToken, err := CheckTheValidityOfTheToken(token)
				if err != nil {
					t.Errorf("CheckTheValidityOfTheToken() error = %v", err)
					return
				}
				if _, err := GetUserID(newToken); err != nil {
					t.Errorf("GetUserID() error = %v", err)
					return
				}
			}
		}()
	}
	wg.Wait()
}
