--[[--
The places this build of the plugin offers. The server lists only books that
are in the reader's collections, so Collections is the one place to browse;
Library, Authors, Series and SmartScopes are left out of the menu and Home.
]]

local Places = {}

local LINKS = { collections = true, device = true, search = true }

function Places.shows(link)
    return LINKS[link] == true
end

-- A board saved before keeps its other widgets when a link is left out.
function Places.keepsWidget(item)
    if type(item) ~= "table" or item.type ~= "link" then return true end
    return Places.shows(item.props and item.props.link)
end

return Places
