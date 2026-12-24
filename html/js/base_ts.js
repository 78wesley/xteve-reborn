// escapeHTML neutralizes markup in a string before it's used inside an
// innerHTML assignment. Needed anywhere provider-controlled data (channel
// names, group titles, etc. from an M3U/XMLTV source) ends up in a spot
// that renders HTML rather than plain text, since that data isn't trusted.
function escapeHTML(value) {
    var div = document.createElement("div");
    div.textContent = value;
    return div.innerHTML;
}
// copyTextToClipboard copies text on both HTTPS/localhost pages (where the
// modern Clipboard API works) and plain-HTTP LAN pages (where it doesn't -
// navigator.clipboard requires a secure context, but this app is normally
// reached over http://<lan-ip>:<port>, not localhost). Falls back to the
// old select-and-execCommand trick, which has no such restriction. Reports
// success/failure via toast rather than assuming the write worked, since a
// silent failure here would tell the user something was copied when it
// wasn't.
function copyTextToClipboard(text) {
    function succeeded() {
        showToast("{{.clipboard.copied}}", "success");
    }
    function failed() {
        showToast("{{.clipboard.copyFailed}}", "error");
    }
    function legacyCopy() {
        var textarea = document.createElement("TEXTAREA");
        textarea.value = text;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        var success = false;
        try {
            success = document.execCommand("copy");
        }
        catch (e) {
            success = false;
        }
        document.body.removeChild(textarea);
        return success;
    }
    if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(succeeded, function () {
            legacyCopy() ? succeeded() : failed();
        });
        return;
    }
    legacyCopy() ? succeeded() : failed();
}
// checkForUpdates triggers a fresh GitHub release check on demand, rather
// than waiting for the once-a-day scheduled one - the result (an alert
// response) shows up as a toast; the persistent "Update available" banner
// itself is populated from clientInfo on the next response.
function checkForUpdates() {
    var server = new Server("checkForUpdates");
    server.request(new Object());
}
// installUpdate re-checks for and installs a newer release, then restarts
// the process - triggered by the dashboard banner's "Install Now" button
// or the Settings page action of the same name.
function installUpdate() {
    var server = new Server("installUpdate");
    server.request(new Object());
}
// checkSources checks every playlist/XMLTV source for changes right now
// instead of waiting for the next periodic check. Runs in the background
// on the server; the result shows in the Log and the dashboard's times.
function checkSources() {
    var server = new Server("checkSources");
    server.request(new Object());
}
// showToast replaces the old native alert() popups, which block the whole
// page until dismissed and look jarring next to the rest of the UI. Errors
// stay up longer than informational messages since they're more likely to
// need re-reading; any toast can also be dismissed early with a click.
function showToast(message, type, duration) {
    if (!message) {
        return;
    }
    if (!type) {
        type = "error";
    }
    if (!duration) {
        duration = (type == "error") ? 8000 : 5000;
    }
    var container = document.getElementById("toast-container");
    if (!container) {
        container = document.createElement("DIV");
        container.id = "toast-container";
        document.body.appendChild(container);
    }
    var toast = document.createElement("DIV");
    toast.className = "toast toast-" + type;
    toast.textContent = message;
    var dismissed = false;
    var dismiss = function () {
        if (dismissed) {
            return;
        }
        dismissed = true;
        toast.className += " toast-closing";
        setTimeout(function () {
            if (toast.parentNode) {
                toast.parentNode.removeChild(toast);
            }
        }, 200);
    };
    toast.onclick = dismiss;
    container.appendChild(toast);
    setTimeout(dismiss, duration);
}
var SERVER = new Object();
var BULK_EDIT = false;
var COLUMN_TO_SORT;
var SEARCH_MAPPING = new Object();
var UNDO = new Object();
var SERVER_CONNECTION = false;
var LOG_POLL_CONNECTION = false;
var WS_AVAILABLE = false;
// Menü
var menuItems = new Array();
menuItems.push(new MainMenuItem("playlist", "{{.mainMenu.item.playlist}}", "nav-playlist.svg", "{{.mainMenu.headline.playlist}}"));
//menuItems.push(new MainMenuItem("pmsID", "{{.mainMenu.item.pmsID}}", "number.png", "{{.mainMenu.headline.pmsID}}"))
menuItems.push(new MainMenuItem("filter", "{{.mainMenu.item.filter}}", "nav-filter.svg", "{{.mainMenu.headline.filter}}"));
menuItems.push(new MainMenuItem("xmltv", "{{.mainMenu.item.xmltv}}", "nav-xmltv.svg", "{{.mainMenu.headline.xmltv}}"));
menuItems.push(new MainMenuItem("mapping", "{{.mainMenu.item.mapping}}", "nav-mapping.svg", "{{.mainMenu.headline.mapping}}"));
menuItems.push(new MainMenuItem("users", "{{.mainMenu.item.users}}", "nav-users.svg", "{{.mainMenu.headline.users}}"));
menuItems.push(new MainMenuItem("settings", "{{.mainMenu.item.settings}}", "nav-settings.svg", "{{.mainMenu.headline.settings}}"));
menuItems.push(new MainMenuItem("log", "{{.mainMenu.item.log}}", "nav-log.svg", "{{.mainMenu.headline.log}}"));
menuItems.push(new MainMenuItem("logout", "{{.mainMenu.item.logout}}", "nav-logout.svg", "{{.mainMenu.headline.logout}}"));
// Kategorien für die Einstellungen
var settingsCategory = new Array();
settingsCategory.push(new SettingsCategoryItem("{{.settings.category.general}}", "tuner,epgSource,api"));
settingsCategory.push(new SettingsCategoryItem("{{.settings.category.files}}", "update,source.check.interval,files.update,temp.path,cache.images,xepg.replace.missing.images"));
settingsCategory.push(new SettingsCategoryItem("{{.settings.category.appUpdates}}", "xteveAutoUpdate"));
settingsCategory.push(new SettingsCategoryItem("{{.settings.category.streaming}}", "buffer,udpxy,buffer.size.kb,buffer.timeout,user.agent,ffmpeg.path,ffmpeg.options,vlc.path,vlc.options"));
settingsCategory.push(new SettingsCategoryItem("{{.settings.category.backup}}", "backup.path,backup.keep"));
settingsCategory.push(new SettingsCategoryItem("{{.settings.category.authentication}}", "authentication.web,authentication.pms,authentication.m3u,authentication.xml,authentication.api"));
function showPopUpElement(elm) {
    var allElements = new Array("popup-custom");
    for (var i = 0; i < allElements.length; i++) {
        showElement(allElements[i], false);
    }
    showElement(elm, true);
    setTimeout(function () {
        showElement("popup", true);
    }, 10);
    return;
}
// askConfirm asks in the page's own dialog instead of the blocking native
// confirm(). onYes runs only when the confirming button is pressed.
function askConfirm(message, yesLabel, onYes) {
    var box = document.getElementById("popup-custom");
    box.innerHTML = "";
    var text = document.createElement("P");
    text.textContent = message;
    text.style.whiteSpace = "pre-line";
    box.appendChild(text);
    var cancel = document.createElement("INPUT");
    cancel.setAttribute("type", "button");
    cancel.setAttribute("value", "{{.button.cancel}}");
    cancel.onclick = function () { showElement("popup", false); };
    box.appendChild(cancel);
    var yes = document.createElement("INPUT");
    yes.setAttribute("type", "button");
    yes.setAttribute("value", yesLabel);
    yes.onclick = function () {
        showElement("popup", false);
        onYes();
    };
    box.appendChild(yes);
    showPopUpElement("popup-custom");
}
function showElement(elmID, type) {
    var cssClass;
    switch (type) {
        case true:
            cssClass = "block";
            break;
        case false:
            cssClass = "none";
            break;
    }
    document.getElementById(elmID).className = cssClass;
}
function changeButtonAction(element, buttonID, attribute) {
    var value = element.options[element.selectedIndex].value;
    document.getElementById(buttonID).setAttribute(attribute, value);
}
function getLocalData(dataType, id) {
    var data = new Object();
    switch (dataType) {
        case "m3u":
            data = SERVER["settings"]["files"][dataType][id];
            break;
        case "hdhr":
            data = SERVER["settings"]["files"][dataType][id];
            break;
        case "filter":
        case "custom-filter":
        case "group-title":
            if (id == -1) {
                data["active"] = true;
                data["caseSensitive"] = false;
                data["description"] = "";
                data["exclude"] = "";
                data["filter"] = "";
                data["include"] = "";
                data["name"] = "";
                data["type"] = "group-title";
                SERVER["settings"]["filter"][id] = data;
            }
            data = SERVER["settings"]["filter"][id];
            break;
        case "xmltv":
            data = SERVER["settings"]["files"][dataType][id];
            break;
        case "users":
            data = SERVER["users"][id]["data"];
            break;
        case "mapping":
            data = SERVER["xepg"]["epgMapping"][id];
            break;
        case "m3uGroups":
            data = SERVER["data"]["playlist"]["m3u"]["groups"];
            break;
    }
    return data;
}
function getObjKeys(obj) {
    var keys = new Array();
    for (var i in obj) {
        if (obj.hasOwnProperty(i)) {
            keys.push(i);
        }
    }
    return keys;
}
function getAllSelectedChannels() {
    var channels = new Array();
    if (BULK_EDIT == false) {
        return channels;
    }
    var trs = document.getElementById("content_table").getElementsByTagName("TR");
    for (var i = 1; i < trs.length; i++) {
        if (trs[i].style.display != "none") {
            if (trs[i].firstChild.firstChild.checked == true) {
                channels.push(trs[i].id);
            }
        }
    }
    return channels;
}
function selectAllChannels() {
    var bulk = false;
    var trs = document.getElementById("content_table").getElementsByTagName("TR");
    if (trs[0].firstChild.firstChild.checked == true) {
        bulk = true;
    }
    for (var i = 1; i < trs.length; i++) {
        if (trs[i].style.display != "none") {
            switch (bulk) {
                case true:
                    trs[i].firstChild.firstChild.checked = true;
                    break;
                case false:
                    trs[i].firstChild.firstChild.checked = false;
                    break;
            }
        }
    }
    return;
}
function bulkEdit() {
    BULK_EDIT = !BULK_EDIT;
    var className;
    var rows = document.getElementsByClassName("bulk");
    switch (BULK_EDIT) {
        case true:
            className = "bulk showBulk";
            break;
        case false:
            className = "bulk hideBulk";
            break;
    }
    for (var i = 0; i < rows.length; i++) {
        rows[i].className = className;
        rows[i].checked = false;
    }
    return;
}
function sortTable(column) {
    //console.log(columm);
    if (column == COLUMN_TO_SORT) {
        return;
    }
    var table = document.getElementById("content_table");
    var tableHead = table.getElementsByTagName("TR")[0];
    var tableItems = tableHead.getElementsByTagName("TD");
    var sortObj = new Object();
    var x, xValue;
    var tableHeader;
    var sortByString = false;
    if (column > 0 && COLUMN_TO_SORT > 0) {
        tableItems[COLUMN_TO_SORT].className = "pointer";
        tableItems[column].className = "sortThis";
    }
    COLUMN_TO_SORT = column;
    var rows = table.rows;
    if (rows[1] != undefined) {
        tableHeader = rows[0];
        x = rows[1].getElementsByTagName("TD")[column];
        for (i = 1; i < rows.length; i++) {
            x = rows[i].getElementsByTagName("TD")[column];
            switch (x.childNodes[0].tagName.toLowerCase()) {
                case "input":
                    xValue = x.getElementsByTagName("INPUT")[0].value.toLowerCase();
                    break;
                case "p":
                    xValue = x.getElementsByTagName("P")[0].innerText.toLowerCase();
                    break;
                default: console.log(x.childNodes[0].tagName);
            }
            if (xValue == "") {
                xValue = i;
                sortObj[i] = rows[i];
            }
            else {
                switch (isNaN(xValue)) {
                    case false:
                        xValue = parseFloat(xValue);
                        sortObj[xValue] = rows[i];
                        break;
                    case true:
                        sortByString = true;
                        sortObj[xValue.toLowerCase() + i] = rows[i];
                        break;
                }
            }
        }
        while (table.firstChild) {
            table.removeChild(table.firstChild);
        }
        var sortValues = getObjKeys(sortObj);
        if (sortByString == true) {
            sortValues.sort();
            console.log(sortValues);
        }
        else {
            function sortFloat(a, b) {
                return a - b;
            }
            sortValues.sort(sortFloat);
        }
        table.appendChild(tableHeader);
        for (var i = 0; i < sortValues.length; i++) {
            table.appendChild(sortObj[sortValues[i]]);
        }
    }
    return;
}
function createSearchObj() {
    SEARCH_MAPPING = new Object();
    var data = SERVER["xepg"]["epgMapping"];
    var channels = getObjKeys(data);
    var channelKeys = ["x-active", "x-channelID", "x-name", "_file.m3u.name", "x-group-title", "x-xmltv-file"];
    channels.forEach(function (id) {
        channelKeys.forEach(function (key) {
            if (key == "x-active") {
                switch (data[id][key]) {
                    case true:
                        SEARCH_MAPPING[id] = "online ";
                        break;
                    case false:
                        SEARCH_MAPPING[id] = "offline ";
                        break;
                }
            }
            else {
                if (key == "x-xmltv-file") {
                    var xmltvFile = getValueFromProviderFile(data[id][key], "xmltv", "name");
                    if (xmltvFile != undefined) {
                        SEARCH_MAPPING[id] = SEARCH_MAPPING[id] + xmltvFile + " ";
                    }
                }
                else {
                    SEARCH_MAPPING[id] = SEARCH_MAPPING[id] + data[id][key] + " ";
                }
            }
        });
    });
    return;
}
// Dropdowns above the mapping table. "" shows everything. The table is rebuilt
// on every save, so the choice lives here, and in the browser across reloads.
var MAPPING_FILTER_KEY = "xteve.mappingFilter";
var MAPPING_FILTER = loadMappingFilter();
function loadMappingFilter() {
    var filter = { "status": "", "group": "", "playlist": "", "guide": "" };
    try {
        var saved = JSON.parse(localStorage.getItem(MAPPING_FILTER_KEY));
        getObjKeys(filter).forEach(function (key) {
            if (saved != null && typeof saved[key] == "string") {
                filter[key] = saved[key];
            }
        });
    }
    catch (e) {
        // Storage blocked or unreadable: start with everything shown.
    }
    return filter;
}
function setMappingFilter(key, value) {
    MAPPING_FILTER[key] = value;
    saveMappingFilter();
    searchInMapping();
    return;
}
function resetMappingFilter() {
    getObjKeys(MAPPING_FILTER).forEach(function (key) {
        MAPPING_FILTER[key] = "";
    });
    document.getElementById("searchMapping").value = "";
    saveMappingFilter();
    searchInMapping();
    return;
}
function saveMappingFilter() {
    try {
        localStorage.setItem(MAPPING_FILTER_KEY, JSON.stringify(MAPPING_FILTER));
    }
    catch (e) {
        // Not remembered after a reload, but still applied.
    }
    return;
}
// The values a channel has for each dropdown.
function getMappingFilterValues(channel, guideUse) {
    var status = [channel["x-active"] == true ? "active" : "inactive"];
    if (channel["x-active"] == true && guideUse[getGuideChannel(channel)] > 1) {
        status.push("duplicate");
    }
    return {
        "status": status,
        "group": [channel["x-group-title"]],
        "playlist": [channel["_file.m3u.id"]],
        "guide": [hasGuide(channel) ? channel["x-xmltv-file"] : "-"]
    };
}
function hasGuide(channel) {
    return !!channel["x-xmltv-file"] && channel["x-xmltv-file"] != "-" && !!channel["x-mapping"] && channel["x-mapping"] != "-";
}
// Identifies the guide channel, or "" if there is none. Dummy guides are
// shared on purpose and never make two channels duplicates.
function getGuideChannel(channel) {
    if (hasGuide(channel) == false || channel["x-xmltv-file"] == "xTeVe Dummy") {
        return "";
    }
    return channel["x-xmltv-file"] + "|" + channel["x-mapping"];
}
function createMappingFilterSelect(key, title, options) {
    var select = document.createElement("SELECT");
    select.id = "mapping-filter-" + key;
    select.setAttribute("aria-label", title);
    select.title = title;
    select.setAttribute("onchange", "javascript: setMappingFilter('" + key + "', this.value)");
    options.forEach(function (item) {
        var option = document.createElement("OPTION");
        option.value = item["value"];
        // textContent: group titles come from the provider
        option.textContent = item["text"];
        select.appendChild(option);
    });
    select.value = MAPPING_FILTER[key];
    if (MAPPING_FILTER[key] != "") {
        select.className = "filterOn";
    }
    return select;
}
// Applies the dropdowns and the search field to the mapping table. Hidden rows
// get display "none", which also keeps them out of bulk edit.
function searchInMapping() {
    var data = SERVER["xepg"]["epgMapping"];
    var ids = getObjKeys(data);
    var wrapper = document.getElementById("mapping-filters");
    if (ids.length == 0 || !wrapper) {
        return;
    }
    var guideUse = new Object();
    ids.forEach(function (id) {
        var guide = getGuideChannel(data[id]);
        if (guide != "" && data[id]["x-active"] == true) {
            guideUse[guide] = (guideUse[guide] || 0) + 1;
        }
    });
    var keys = getObjKeys(MAPPING_FILTER);
    var values = new Object();
    var known = { "status": { "active": true, "inactive": true, "duplicate": true }, "group": {}, "playlist": {}, "guide": { "-": true } };
    ids.forEach(function (id) {
        values[id] = getMappingFilterValues(data[id], guideUse);
        keys.forEach(function (key) {
            values[id][key].forEach(function (value) { known[key][value] = true; });
        });
    });
    // A remembered group, playlist or guide that is gone would hide every row.
    keys.forEach(function (key) {
        if (MAPPING_FILTER[key] != "" && known[key].hasOwnProperty(MAPPING_FILTER[key]) == false) {
            MAPPING_FILTER[key] = "";
        }
    });
    // Each dropdown counts the channels the other dropdowns leave over.
    var counts = { "status": {}, "group": {}, "playlist": {}, "guide": {} };
    var visible = new Object();
    ids.forEach(function (id) {
        var failed = keys.filter(function (key) { return MAPPING_FILTER[key] != "" && values[id][key].indexOf(MAPPING_FILTER[key]) == -1; });
        visible[id] = (failed.length == 0);
        keys.forEach(function (key) {
            if (failed.length == 0 || (failed.length == 1 && failed[0] == key)) {
                values[id][key].forEach(function (value) {
                    counts[key][value] = (counts[key][value] || 0) + 1;
                });
            }
        });
    });
    var search = document.getElementById("searchMapping");
    var searchValue = search.value.toLowerCase();
    var trs = document.getElementById("content_table").getElementsByTagName("TR");
    var shown = 0;
    for (var i = 1; i < trs.length; i++) {
        var row = trs[i];
        if (visible[row.id] == true && SEARCH_MAPPING[row.id].toLowerCase().indexOf(searchValue) != -1) {
            row.style.display = "";
            shown++;
        }
        else {
            row.style.display = "none";
        }
    }
    // Options: fixed ones always, the others only if they still lead somewhere.
    var option = function (key, value, text) {
        return { "value": value, "text": text + " (" + (counts[key][value] || 0) + ")" };
    };
    var listed = function (key, name) {
        return getObjKeys(known[key])
            .filter(function (value) { return value != "-" && (counts[key][value] > 0 || value == MAPPING_FILTER[key]); })
            .map(function (value) { return option(key, value, name(value) || value); })
            .sort(function (a, b) { return a["text"].localeCompare(b["text"]); });
    };
    var selects = [
        createMappingFilterSelect("status", "{{.mapping.filters.status.title}}", [
            { "value": "", "text": "{{.mapping.filters.status.all}}" },
            option("status", "active", "{{.mapping.filters.status.active}}"),
            option("status", "inactive", "{{.mapping.filters.status.inactive}}"),
            option("status", "duplicate", "{{.mapping.filters.status.duplicate}}")
        ]),
        createMappingFilterSelect("group", "{{.mapping.filters.group.title}}", [{ "value": "", "text": "{{.mapping.filters.group.all}}" }].concat(listed("group", function (value) { return value; }))),
        createMappingFilterSelect("guide", "{{.mapping.filters.guide.title}}", [{ "value": "", "text": "{{.mapping.filters.guide.all}}" }]
            .concat(listed("guide", function (value) { return getValueFromProviderFile(value, "xmltv", "name"); }))
            .concat([option("guide", "-", "{{.mapping.filters.guide.none}}")]))
    ];
    if (getObjKeys(known["playlist"]).length > 1) {
        selects.push(createMappingFilterSelect("playlist", "{{.mapping.filters.playlist.title}}", [{ "value": "", "text": "{{.mapping.filters.playlist.all}}" }].concat(listed("playlist", function (value) { return getValueFromProviderFile(value, "m3u", "name"); }))));
    }
    // Rebuilding the dropdowns must not drop keyboard focus.
    var focused = document.activeElement ? document.activeElement.id : "";
    var filterOn = searchValue != "" || keys.some(function (key) { return MAPPING_FILTER[key] != ""; });
    var selectBox = document.getElementById("mapping-filter-selects");
    selectBox.innerHTML = "";
    selects.forEach(function (select) { selectBox.appendChild(select); });
    document.getElementById("mapping-filter-count").textContent = shown + " / " + ids.length;
    document.getElementById("mapping-filter-reset").style.display = filterOn ? "" : "none";
    if (focused == "mapping-filter-reset" && filterOn == false) {
        focused = "mapping-filter-status";
    }
    if (focused.indexOf("mapping-filter-") == 0) {
        document.getElementById(focused).focus();
    }
    return;
}
function calculateWrapperHeight() {
    if (document.getElementById("box-wrapper")) {
        var elm = document.getElementById("box-wrapper");
        var divs = new Array("myStreamsBox", "clientInfo", "content");
        var elementsHeight = 0 - elm.offsetHeight;
        for (var i = 0; i < divs.length; i++) {
            elementsHeight = elementsHeight + document.getElementById(divs[i]).offsetHeight;
        }
        elm.style.height = window.innerHeight - elementsHeight + "px";
    }
    return;
}
function changeChannelNumber(element) {
    var dbID = element.parentNode.parentNode.id;
    var newNumber = parseFloat(element.value);
    var channelNumbers = [];
    var data = SERVER["xepg"]["epgMapping"];
    var channels = getObjKeys(data);
    if (isNaN(newNumber)) {
        showToast("{{.alert.invalidChannelNumber}}", "error");
        return;
    }
    channels.forEach(function (id) {
        var channelNumber = parseFloat(data[id]["x-channelID"]);
        channelNumbers.push(channelNumber);
    });
    for (var i = 0; i < channelNumbers.length; i++) {
        if (channelNumbers.indexOf(newNumber) == -1) {
            break;
        }
        if (Math.floor(newNumber) == newNumber) {
            newNumber = newNumber + 1;
        }
        else {
            newNumber = newNumber + 0.1;
            newNumber.toFixed(1);
            newNumber = Math.round(newNumber * 10) / 10;
        }
    }
    data[dbID]["x-channelID"] = newNumber.toString();
    element.value = newNumber;
    console.log(data[dbID]["x-channelID"]);
    if (COLUMN_TO_SORT == 1) {
        COLUMN_TO_SORT = -1;
        sortTable(1);
    }
    return;
}
function backup() {
    var data = new Object();
    console.log("Backup data");
    var cmd = "xteveBackup";
    console.log("SEND TO SERVER");
    console.log(data);
    var server = new Server(cmd);
    server.request(data);
    return;
}
function toggleChannelStatus(id) {
    var element;
    var status;
    if (document.getElementById("active")) {
        var checkbox = document.getElementById("active");
        status = (checkbox).checked;
    }
    var ids = getAllSelectedChannels();
    if (ids.length == 0) {
        ids.push(id);
    }
    ids.forEach(function (id) {
        var channel = SERVER["xepg"]["epgMapping"][id];
        channel["x-active"] = status;
        switch (channel["x-active"]) {
            case true:
                if (channel["x-xmltv-file"] == "-" || channel["x-mapping"] == "-") {
                    if (BULK_EDIT == false) {
                        showToast(channel["x-name"] + ": Missing XMLTV file / channel", "warning");
                        checkbox.checked = false;
                    }
                    channel["x-active"] = false;
                }
                break;
            case false:
                // code...
                break;
        }
        if (channel["x-active"] == false) {
            document.getElementById(id).className = "notActiveEPG";
        }
        else {
            document.getElementById(id).className = "activeEPG";
        }
    });
}
// autoFillBackups offers the server-side bulk action that fills every
// channel's empty backup slots with the same channel by name (other providers
// first, then the same provider's variants).
// The server replies with a summary (filled count or why nothing was filled)
// that the dashboard shows as a toast; a guide rebuild runs automatically.
// With dryRun the server only reports the plan - nothing is saved - so the
// result can be inspected before it is applied.
function autoFillBackups(overwrite, dryRun) {
    var request = new Object();
    var options = [];
    if (overwrite == true) {
        options.push("overwrite");
    }
    if (dryRun == true) {
        options.push("dryrun");
    }
    if (options.length > 0) {
        request["options"] = options;
    }
    var server = new Server("autoFillBackups");
    server.request(request);
}
function restore() {
    if (document.getElementById('upload')) {
        document.getElementById('upload').remove();
    }
    var restore = document.createElement("INPUT");
    restore.setAttribute("type", "file");
    restore.setAttribute("class", "notVisible");
    restore.setAttribute("name", "");
    restore.id = "upload";
    document.body.appendChild(restore);
    restore.click();
    restore.onchange = function () {
        var filename = restore.files[0].name;
        askConfirm("File: " + filename + "\n{{.confirm.restore}}", "{{.button.restore}}", function () {
            var reader = new FileReader();
            var file = document.querySelector('input[type=file]').files[0];
            if (file) {
                reader.readAsDataURL(file);
                reader.onload = function () {
                    console.log(reader.result);
                    var data = new Object();
                    var cmd = "xteveRestore";
                    data["base64"] = reader.result;
                    var server = new Server(cmd);
                    server.request(data);
                };
            }
            else {
                showToast("File could not be loaded", "error");
            }
            restore.remove();
        });
    };
    return;
}
function uploadLogo() {
    if (document.getElementById('upload')) {
        document.getElementById('upload').remove();
    }
    var upload = document.createElement("INPUT");
    upload.setAttribute("type", "file");
    upload.setAttribute("class", "notVisible");
    upload.setAttribute("name", "");
    upload.id = "upload";
    document.body.appendChild(upload);
    upload.click();
    upload.onchange = function () {
        var filename = upload.files[0].name;
        var reader = new FileReader();
        var file = document.querySelector('input[type=file]').files[0];
        if (file) {
            reader.readAsDataURL(file);
            reader.onload = function () {
                console.log(reader.result);
                var data = new Object();
                var cmd = "uploadLogo";
                data["base64"] = reader.result;
                data["filename"] = file.name;
                var server = new Server(cmd);
                server.request(data);
                var updateLogo = document.getElementById('update-icon');
                updateLogo.checked = false;
                updateLogo.className = "changed";
            };
        }
        else {
            showToast("File could not be loaded", "error");
        }
        upload.remove();
        return;
    };
}
function checkUndo(key) {
    switch (key) {
        case "epgMapping":
            if (UNDO.hasOwnProperty(key)) {
                SERVER["xepg"][key] = JSON.parse(JSON.stringify(UNDO[key]));
            }
            else {
                UNDO[key] = JSON.parse(JSON.stringify(SERVER["xepg"][key]));
            }
            break;
        default:
            break;
    }
    return;
}
function sortSelect(elem) {
    var tmpAry = [];
    var selectedValue = elem[elem.selectedIndex].value;
    for (var i = 0; i < elem.options.length; i++)
        tmpAry.push(elem.options[i]);
    tmpAry.sort(function (a, b) { return (a.text < b.text) ? -1 : 1; });
    while (elem.options.length > 0)
        elem.options[0] = null;
    var newSelectedIndex = 0;
    for (var i = 0; i < tmpAry.length; i++) {
        elem.options[i] = tmpAry[i];
        if (elem.options[i].value == selectedValue)
            newSelectedIndex = i;
    }
    elem.selectedIndex = newSelectedIndex; // Set new selected index after sorting
    return;
}
function updateLog() {
    console.log("TOKEN");
    var server = new Server("updateLog");
    server.request(new Object());
}
