-- Proves Collections is the one place to browse: the starter boards, the
-- widget library and boards saved before offer no other list, and the
-- Collections page asks the server for collections alone.

package.loaded["gettext"] = function(text) return text end
package.loaded["ffi/util"] = {
    template = function(text, ...)
        local values = { ... }
        return (text:gsub("%%(%d+)", function(index) return tostring(values[tonumber(index)]) end))
    end,
}
local function stub()
    return setmetatable({}, { __index = function() return function() return {} end end })
end
for _, name in ipairs({
    "device", "ui/network/manager", "ui/uimanager", "datetime", "logger", "bookorbit_board_data", "bookorbit_board_metrics",
    "bookorbit_capabilities", "bookorbit_catalog_util", "bookorbit_list_cache", "bookorbit_list_pages",
    "bookorbit_list_view", "bookorbit_on_device_offline", "bookorbit_board_layout", "bookorbit_board_ui", "bookorbit_board_widgets",
}) do
    package.loaded[name] = stub()
end
package.loaded["bookorbit_board_colour"] = { DEFAULT = "off", normalize = function(value) return value end }
package.path = "koreader-plugin/bookorbit.koplugin/?.lua;" .. package.path

local BoardEdit = require("bookorbit_board_edit")
local BoardStore = require("bookorbit_board_store")
local CatalogLists = require("bookorbit_catalog_lists")

local function assertEqual(actual, expected, label)
    if actual ~= expected then
        error(string.format("%s: expected %s, got %s", label, tostring(expected), tostring(actual)))
    end
end

local ALLOWED = { collections = true, device = true, search = true }

for _, cols in ipairs({ 2, 4, 6 }) do
    for _, landscape in ipairs({ false, true }) do
        local has_collections = false
        for _, page in ipairs(BoardStore.starterPages(cols, "reader", true, landscape)) do
            for _, item in ipairs(page.base) do
                if item.type == "link" then
                    assertEqual(ALLOWED[item.props.link], true, "starter link " .. item.props.link)
                    has_collections = has_collections or item.props.link == "collections"
                end
            end
        end
        assertEqual(has_collections, true, "the starter board opens Collections on " .. cols .. " columns")
    end
end

for _, entry in ipairs(BoardEdit.LIBRARY) do
    if entry.type == "link" then assertEqual(ALLOWED[entry.props.link], true, "widget library link " .. entry.props.link) end
end

local settings = { [BoardStore.SETTING_KEY] = { version = BoardStore.VERSION, preset = "reader", tiles = "outline", custom = {
    ["4"] = { pages = { { id = "home", items = {
        { type = "link", cw = 1, rh = 1, props = { link = "library" } },
        { type = "link", cw = 1, rh = 1, props = { link = "collections" } },
        { type = "link", cw = 1, rh = 1, props = { link = "scopes" } },
        { type = "streak", cw = 1, rh = 1 },
    } } } },
} } }
local saved = BoardStore.pages(settings, 4, true, false)[1].base
assertEqual(#saved, 2, "a saved board drops the other places")
assertEqual(saved[1].props.link, "collections", "and keeps Collections")
assertEqual(saved[2].type, "streak", "and its other widgets")

local asked, shown = {}, nil
local catalog = setmetatable({
    client = { catalogSection = function(_, section)
        table.insert(asked, section)
        return { items = { { id = "3", title = "Favorites", count = 2 } } }
    end },
    runConnected = function(_, fn) fn() end,
    fetch = function(_, _text, fn) return fn() end,
    paramsForEntry = function(_, _section, entry) return { collectionId = entry.id } end,
    switchTo = function(_, title, items, context) shown = { title = title, items = items, context = context } end,
}, { __index = CatalogLists })
catalog:loadShelves()
assertEqual(table.concat(asked, ","), "collections", "only collections are requested")
assertEqual(shown.title, "Collections", "the page is named after them")
assertEqual(shown.items[1].params.collectionId, "3", "an entry opens its collection")
assertEqual(#shown.context.shelves.collections, 1, "and the page draws them")

print("bookorbit_collections_only_test: ok")
