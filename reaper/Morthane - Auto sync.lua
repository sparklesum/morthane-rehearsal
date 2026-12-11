-- MORTHANE – AUTO SYNC
-- Runs in the background from the moment REAPER starts (the Morthane app puts it in Scripts/__startup.lua).
-- Every time you SAVE the Morthane setlist project (Cmd/Ctrl+S), it syncs it to the shared Google Drive folder:
-- song changes go up in seconds; the audio (a big zip) only when audio changed. The old audio stays as the backup.
-- Only projects inside the "Morthane Rehearsal" Drive folder (or named "Morthane...") are synced.

local here = debug.getinfo(1, "S").source:match("^@(.*)[/\\]") or (reaper.GetResourcePath() .. "/Scripts/Morthane")
local ok, M = pcall(dofile, here .. "/Morthane - Sync core.lua")
if not ok then reaper.ShowConsoleMsg("Morthane auto sync: can't load the sync core: " .. tostring(M) .. "\n") return end

-- only one copy running
if reaper.GetExtState("Morthane", "autosync_alive") ~= "" and tonumber(reaper.GetExtState("Morthane", "autosync_alive")) and
   reaper.time_precise() - tonumber(reaper.GetExtState("Morthane", "autosync_alive")) < 2 then return end

local function tip(text)
  local x, y = reaper.GetMousePosition()
  reaper.TrackCtl_SetToolTip(text, x + 18, y + 18, true)
end

local last_proj, last_dirty, due, tip_until = nil, nil, nil, 0
local function is_morthane(fn)
  if not fn or fn == "" then return false end
  return fn:find("Morthane Rehearsal", 1, true) ~= nil or (fn:match("([^/\\]+)$") or ""):lower():find("morthane", 1, true) ~= nil
end

local function loop()
  reaper.SetExtState("Morthane", "autosync_alive", tostring(reaper.time_precise()), false)
  local proj, fn = reaper.EnumProjects(-1, "")
  local dirty = reaper.IsProjectDirty(proj)
  if proj ~= last_proj then last_proj, last_dirty = proj, dirty
  else
    if last_dirty == 1 and dirty == 0 and is_morthane(fn) then due = reaper.time_precise() + 1.0 end   -- just saved
    last_dirty = dirty
  end
  if due and reaper.time_precise() >= due then
    due = nil
    local projdir = fn:match("(.*)[/\\]")
    if M.drive_root(projdir, false) then
      tip("MORTHANE: syncing to Google Drive…")
      local okk, msg, audio = M.sync({ ask = false })
      tip("MORTHANE: " .. (okk and msg:match("^[^\n]*") or ("sync failed – " .. tostring(msg))))
      tip_until = reaper.time_precise() + 4
      if okk and msg:find("CHECK THESE") then reaper.ShowConsoleMsg("Morthane sync\n" .. msg .. "\n") end
      if not okk then reaper.ShowConsoleMsg("Morthane sync failed: " .. tostring(msg) .. "\n") end
    end
  end
  if tip_until > 0 and reaper.time_precise() > tip_until then tip_until = 0; reaper.TrackCtl_SetToolTip("", 0, 0, false) end
  reaper.defer(loop)
end
loop()
