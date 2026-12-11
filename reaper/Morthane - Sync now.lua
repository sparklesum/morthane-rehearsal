-- MORTHANE – SYNC NOW
-- Sends the open setlist project to the shared Google Drive folder right away (same as saving, with the
-- auto sync on), and tells you what it did. Hold Shift while starting it to send the audio again too.
local here = debug.getinfo(1, "S").source:match("^@(.*)[/\\]") or (reaper.GetResourcePath() .. "/Scripts/Morthane")
local M = dofile(here .. "/Morthane - Sync core.lua")
local force = reaper.JS_Mouse_GetState and (reaper.JS_Mouse_GetState(8) & 8 == 8) or false
local ok, msg = M.sync({ ask = true, force = force })
reaper.ShowMessageBox((ok and "" or "Not synced: ") .. tostring(msg) .. (ok and "\n\nEveryone's Morthane app picks this up when it starts, or with UPDATE." or ""), "Morthane sync", 0)
