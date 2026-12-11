-- MORTHANE – SYNC CORE (used by "Morthane - Auto sync" and "Morthane - Export for phone")
-- REAPER is the master. This turns the open setlist project into what the Morthane apps play:
--   regions  = songs ("Song" or "Song (WIP)")      markers inside a region = parts
--   tracks   = layers (one item per track per song; item/take/track volume = level; mute = layer off)
-- and puts it in the shared Google Drive folder "Morthane Rehearsal":
--   For the apps (latest songs)/latest.json          songs, parts, levels, lyrics (small, every save)
--   For the apps (latest songs)/Morthane-Latest.zip  the audio, only rewritten when the audio changed
--   For the apps (latest songs)/Morthane-Backup.zip  the audio before that (one backup)
-- Lyrics, cue words and notes come from "Morthane Rehearsal/Morthane text.json".
-- Files are rewritten in place (not deleted and made again), so their Drive links stay the same.

local M = {}
local SEP = package.config:sub(1, 1)
local IS_WIN = reaper.GetOS():find("Win") ~= nil
local IS_MAC = reaper.GetOS():find("OSX") ~= nil or reaper.GetOS():find("mac") ~= nil
local APPS_FOLDER = "For the apps (latest songs)"

------------------------------------------------------------------ small JSON
local function esc(s)
  return '"' .. tostring(s):gsub('[%c"\\]', function(c)
    local m = { ['"'] = '\\"', ['\\'] = '\\\\', ['\n'] = '\\n', ['\r'] = '\\r', ['\t'] = '\\t' }
    return m[c] or string.format('\\u%04x', c:byte())
  end) .. '"'
end
local function is_array(t)
  if type(t) ~= "table" then return false end
  local n = 0; for _ in pairs(t) do n = n + 1 end
  if n == 0 then return getmetatable(t) == M.ARRAY end
  for i = 1, n do if t[i] == nil then return false end end
  return true
end
M.ARRAY = {}
local function enc(v, ind)
  ind = ind or ""
  local t = type(v)
  if t == "nil" then return "null" end
  if t == "boolean" then return v and "true" or "false" end
  if t == "number" then
    if v ~= v or v == math.huge or v == -math.huge then return "0" end
    if math.type and math.type(v) == "integer" then return tostring(v) end
    local s = string.format("%.6f", v):gsub("0+$", ""):gsub("%.$", ""); if s == "-0" then s = "0" end; return s
  end
  if t == "string" then return esc(v) end
  local ni = ind .. " "
  if is_array(v) then
    if #v == 0 then return "[]" end
    local simple = true; for _, x in ipairs(v) do if type(x) == "table" then simple = false end end
    local out = {}; for _, x in ipairs(v) do out[#out + 1] = enc(x, ni) end
    if simple then return "[" .. table.concat(out, ", ") .. "]" end
    return "[\n" .. ni .. table.concat(out, ",\n" .. ni) .. "\n" .. ind .. "]"
  end
  local keys = {}; for k in pairs(v) do keys[#keys + 1] = tostring(k) end
  table.sort(keys, function(a, b)
    local order = { name = 1, bpm = 2, beatsPerBar = 3, length = 4, unfinished = 5, file = 1, start = 2, gain_db = 3 }
    local oa, ob = order[a] or 99, order[b] or 99
    if oa ~= ob then return oa < ob end
    return a < b
  end)
  local out = {}
  for _, k in ipairs(keys) do out[#out + 1] = esc(k) .. ": " .. enc(v[k], ni) end
  if #out == 0 then return "{}" end
  return "{\n" .. ni .. table.concat(out, ",\n" .. ni) .. "\n" .. ind .. "}"
end
M.json_encode = function(v) return enc(v, "") end

function M.json_decode(s)
  local pos = 1
  local function ws() pos = s:find("[^ \t\r\n]", pos) or #s + 1 end
  local val
  local function str()
    pos = pos + 1; local out = {}
    while true do
      local c = s:sub(pos, pos)
      if c == "" then error("unterminated string") end
      if c == '"' then pos = pos + 1; break end
      if c == "\\" then
        local e = s:sub(pos + 1, pos + 1)
        local map = { n = "\n", r = "\r", t = "\t", b = "\b", f = "\f", ['"'] = '"', ["\\"] = "\\", ["/"] = "/" }
        if e == "u" then
          local cp = tonumber(s:sub(pos + 2, pos + 5), 16) or 63
          if cp >= 0xD800 and cp <= 0xDBFF and s:sub(pos + 6, pos + 7) == "\\u" then
            local lo = tonumber(s:sub(pos + 8, pos + 11), 16) or 0
            cp = 0x10000 + (cp - 0xD800) * 0x400 + (lo - 0xDC00); pos = pos + 6
          end
          out[#out + 1] = utf8.char(cp); pos = pos + 6
        else out[#out + 1] = map[e] or e; pos = pos + 2 end
      else
        local nx = s:find('["\\]', pos) or #s + 1
        out[#out + 1] = s:sub(pos, nx - 1); pos = nx
      end
    end
    return table.concat(out)
  end
  val = function()
    ws(); local c = s:sub(pos, pos)
    if c == "{" then
      pos = pos + 1; local o = {}; ws()
      if s:sub(pos, pos) == "}" then pos = pos + 1; return o end
      while true do
        ws(); local k = str(); ws(); pos = pos + 1   -- :
        o[k] = val(); ws()
        local d = s:sub(pos, pos); pos = pos + 1
        if d == "}" then return o end
      end
    elseif c == "[" then
      pos = pos + 1; local a = setmetatable({}, M.ARRAY); ws()
      if s:sub(pos, pos) == "]" then pos = pos + 1; return a end
      while true do
        a[#a + 1] = val(); ws()
        local d = s:sub(pos, pos); pos = pos + 1
        if d == "]" then return a end
      end
    elseif c == '"' then return str()
    elseif s:sub(pos, pos + 3) == "true" then pos = pos + 4; return true
    elseif s:sub(pos, pos + 4) == "false" then pos = pos + 5; return false
    elseif s:sub(pos, pos + 3) == "null" then pos = pos + 4; return nil
    else
      local n = s:match("^-?%d+%.?%d*[eE]?[-+]?%d*", pos)
      if not n or n == "" then error("bad json at " .. pos) end
      pos = pos + #n; return tonumber(n)
    end
  end
  local ok, r = pcall(val)
  if ok then return r end
  return nil
end

------------------------------------------------------------------ files
local function read_all(p) local f = io.open(p, "rb"); if not f then return nil end; local d = f:read("a"); f:close(); return d end
local function exists(p) local f = io.open(p, "rb"); if f then f:close(); return true end; return false end
local function size_of(p) local f = io.open(p, "rb"); if not f then return -1 end; local n = f:seek("end"); f:close(); return n end
-- copy INTO an existing file (keeps the file, so Google Drive keeps its link)
local function copy_into(src, dst)
  local i = io.open(src, "rb"); if not i then return false end
  local o = io.open(dst, "r+b") or io.open(dst, "wb"); if not o then i:close(); return false end
  o:seek("set", 0)
  local n = 0
  while true do local b = i:read(1 << 20); if not b then break end; o:write(b); n = n + #b end
  i:close()
  -- a shorter new file: Lua can't truncate, so rewrite the file the plain way
  local old = o:seek("end"); o:close()
  if old > n then
    i = io.open(src, "rb"); o = io.open(dst, "wb")
    while true do local b = i:read(1 << 20); if not b then break end; o:write(b) end
    i:close(); o:close()
  end
  return true
end
local function write_text(p, txt) local f = io.open(p, "wb"); if not f then return false end; f:write(txt); f:close(); return true end
M.write_text = write_text

-- a quick fingerprint of an audio file: name, size, and two slices of its bytes
local function fingerprint(p)
  local f = io.open(p, "rb"); if not f then return "missing" end
  local n = f:seek("end"); local h = n
  for _, at in ipairs({ 0, math.floor(n / 2), math.max(0, n - 4096) }) do
    f:seek("set", at); local b = f:read(4096) or ""
    for k = 1, #b, 7 do h = (h * 31 + b:byte(k)) % 4294967291 end
  end
  f:close(); return string.format("%d-%08x", n, h)
end

------------------------------------------------------------------ where things go
-- the "Morthane Rehearsal" Drive folder: above the project, or the folder picked before
function M.drive_root(projdir, ask)
  local d = projdir
  while d and d ~= "" do
    local leaf = d:match("[^/\\]+$")
    if leaf == "Morthane Rehearsal" then return d end
    local up = d:match("^(.*)[/\\][^/\\]+$"); if not up or up == d then break end; d = up
  end
  local saved = reaper.GetExtState("Morthane", "drive_root")
  if saved ~= "" and exists(saved .. SEP .. APPS_FOLDER .. SEP .. "latest.json") then return saved end
  if not ask then return nil end
  local ok, p = reaper.GetUserInputs("Morthane – where is the shared Google Drive folder?", 1,
    "Path of 'Morthane Rehearsal':,extrawidth=420", saved ~= "" and saved or "")
  if not ok or p == "" then return nil end
  p = p:gsub("[/\\]+$", "")
  reaper.SetExtState("Morthane", "drive_root", p, true)
  return p
end

------------------------------------------------------------------ read the project
local function layer_of(name)
  local n = name:upper()
  if n:find("FULL") then return "FULL" end
  if n:find("NO VOCAL") or n:find("INSTRUMENTAL") or n:find("BAND") then return "INSTRUMENTAL" end
  if n:find("VOC") or n:find("VOX") then return "VOCALS" end
  if n:find("DRUM") then return "DRUMS" end
  if n:find("GUIT") then return "GUITARS" end
  if n:find("BASS") then return "BASS" end
  if n:find("SYNTH") then return "SYNTHS" end
  if n:find("PIANO") or n:find("KEYS") then return "PIANO" end
  return nil
end

-- returns { songs = { {folder, song(table), files = {layer = sourcepath}} }, order, problems, audiokey }
function M.read_project(text)
  local _, projfn = reaper.EnumProjects(-1, "")
  local songs, problems, order = {}, {}, setmetatable({}, M.ARRAY)
  local _, nmark, nrgn = reaper.CountProjectMarkers(0)
  local regions = {}
  for i = 0, nmark + nrgn - 1 do
    local _, isrgn, pos, rend, name = reaper.EnumProjectMarkers3(0, i)
    if isrgn then regions[#regions + 1] = { a = pos, b = rend, name = name } end
  end
  if #regions == 0 then
    regions[1] = { a = 0, b = reaper.GetProjectLength(0), name = (projfn:match("([^/\\]+)%.[Rr][Pp][Pp]$") or "Song") }
  end
  table.sort(regions, function(x, y) return x.a < y.a end)
  local keyparts = {}
  for si, g in ipairs(regions) do
    local wip = g.name:find("%(WIP%)") ~= nil
    local title = g.name:gsub("%s*%(WIP%)%s*", ""):gsub("^%s+", ""):gsub("%s+$", "")
    local folder = string.format("%02d %s", si, title:gsub("[/\\:%*%?\"<>|]", ""))
    order[#order + 1] = folder
    local beats, _, bpm = reaper.TimeMap_GetTimeSigAtTime(0, g.a + 0.001)
    beats = beats or 4
    local barlen = beats * 60 / bpm
    local tx = (text and text.songs and text.songs[title]) or {}
    local txparts = tx.parts or {}
    local parts = setmetatable({}, M.ARRAY)
    for i = 0, nmark + nrgn - 1 do
      local _, isrgn, pos, _, name = reaper.EnumProjectMarkers3(0, i)
      if not isrgn and pos >= g.a - 0.01 and pos < g.b then
        local pname = name ~= "" and name or ("PART " .. (#parts + 1))
        local p = { name = pname, bar = math.floor((pos - g.a) / barlen + 0.5) + 1 }
        local t = txparts[pname]
        if t then
          if t.lyrics then p.lyrics = setmetatable(t.lyrics, M.ARRAY) end
          if t.cue and t.cue ~= "" then p.cue = t.cue end
          if t.notes and t.notes ~= "" then p.notes = t.notes end
        end
        parts[#parts + 1] = p
      end
    end
    table.sort(parts, function(x, y) return x.bar < y.bar end)
    if #parts == 0 then parts[1] = { name = "START", bar = 1 } end
    local tracks, files, used = {}, {}, {}
    for ti = 0, reaper.CountTracks(0) - 1 do
      local tr = reaper.GetTrack(0, ti)
      local _, tname = reaper.GetTrackName(tr)
      local found = {}
      for ii = 0, reaper.CountTrackMediaItems(tr) - 1 do
        local it = reaper.GetTrackMediaItem(tr, ii)
        local p = reaper.GetMediaItemInfo_Value(it, "D_POSITION")
        local l = reaper.GetMediaItemInfo_Value(it, "D_LENGTH")
        if p < g.b and p + l > g.a then found[#found + 1] = it end
      end
      if #found > 1 then problems[#problems + 1] = g.name .. ": track \"" .. tname .. "\" has " .. #found .. " items – glue them into one (Cmd/Ctrl+G)" end
      local it = found[1]
      local take = it and reaper.GetActiveTake(it)
      if take and not reaper.TakeIsMIDI(take) then
        local layer = layer_of(tname)
        if not layer or used[layer] then layer = (not used.OTHER) and "OTHER" or nil end
        if not layer then problems[#problems + 1] = g.name .. ": no room in the app for track \"" .. tname .. "\" (skipped)"
        else
          used[layer] = true
          local src = reaper.GetMediaItemTake_Source(take)
          local parent = reaper.GetMediaSourceParent(src); if parent then src = parent end
          local file = reaper.GetMediaSourceFileName(src, "")
          local ext = (file:match("%.([%w]+)$") or "wav"):lower()
          local pos = reaper.GetMediaItemInfo_Value(it, "D_POSITION")
          local offs = reaper.GetMediaItemTakeInfo_Value(take, "D_STARTOFFS")
          local vol = reaper.GetMediaItemInfo_Value(it, "D_VOL") * reaper.GetMediaItemTakeInfo_Value(take, "D_VOL") * reaper.GetMediaTrackInfo_Value(tr, "D_VOL")
          local muted = reaper.GetMediaItemInfo_Value(it, "B_MUTE") > 0 or reaper.GetMediaTrackInfo_Value(tr, "B_MUTE") > 0
          local t = { file = layer .. "." .. ext, start = (g.a - pos) + offs, gain_db = (vol > 0) and 20 * math.log(vol, 10) or -60 }
          if layer == "OTHER" or (layer == "GUITARS" and not tname:upper():find("BASS")) then t.label = tname:upper() end
          if muted and layer ~= "FULL" then t.hide = true end
          tracks[layer] = t; files[layer] = file
          keyparts[#keyparts + 1] = folder .. "/" .. t.file .. "=" .. fingerprint(file)
        end
      end
    end
    local song = { name = title, bpm = bpm, beatsPerBar = beats, length = g.b - g.a, tracks = tracks, parts = parts, fromReaper = true }
    if wip then song.unfinished = true end
    if tx.bible then song.bible = tx.bible end
    songs[#songs + 1] = { folder = folder, song = song, files = files }
  end
  table.sort(keyparts)
  -- the audio key: changes only when an audio file (or which file a layer uses) changes
  local h = 0; local all = table.concat(keyparts, "|")
  for k = 1, #all do h = (h * 33 + all:byte(k)) % 4294967291 end
  return { songs = songs, order = order, problems = problems, audiokey = string.format("%d-%08x", #keyparts, h), projfn = projfn }
end

------------------------------------------------------------------ write the package
local function tmpdir()
  local base = reaper.GetResourcePath() .. SEP .. "Morthane-tmp"
  reaper.RecursiveCreateDirectory(base, 0)
  return base
end
local function rm_tree(dir)
  if IS_WIN then reaper.ExecProcess('cmd.exe /C rmdir /S /Q "' .. dir .. '"', 0)
  else reaper.ExecProcess('/bin/rm -rf "' .. dir .. '"', 0) end
end
local function make_zip(dir, zip)
  os.remove(zip)
  if IS_WIN then
    reaper.ExecProcess('powershell -NoProfile -Command "Compress-Archive -Path \'' .. dir .. '\\*\' -DestinationPath \'' .. zip .. '\' -Force"', 0)
  elseif IS_MAC then
    reaper.ExecProcess('/bin/sh -c "cd \\"' .. dir .. '\\" && /usr/bin/zip -q -r -X \\"' .. zip .. '\\" ."', 0)
  else
    reaper.ExecProcess('/bin/sh -c "cd \\"' .. dir .. '\\" && zip -q -r -X \\"' .. zip .. '\\" ."', 0)
  end
  return exists(zip)
end

local function song_table(P)
  local t = {}; for _, s in ipairs(P.songs) do t[s.folder] = s.song end; return t
end

-- write everything; returns a message, and whether the audio went up too
function M.sync(opts)
  opts = opts or {}
  local _, projfn = reaper.EnumProjects(-1, "")
  if projfn == "" then return false, "Save the project first." end
  local projdir = projfn:match("(.*)[/\\]")
  local root = opts.root or M.drive_root(projdir, opts.ask)
  if not root then return false, "No shared Google Drive folder found (\"Morthane Rehearsal\")." end
  local apps = root .. SEP .. APPS_FOLDER
  reaper.RecursiveCreateDirectory(apps, 0)
  local text = M.json_decode(read_all(root .. SEP .. "Morthane text.json") or "") or {}
  local P = M.read_project(text)
  local latest_path = apps .. SEP .. "latest.json"
  local old = M.json_decode(read_all(latest_path) or "") or {}
  local songs = song_table(P)
  local audio_changed = old.audio ~= P.audiokey or not exists(apps .. SEP .. "Morthane-Latest.zip") or opts.force
  local same_songs = old.songs and M.json_encode(old.songs) == M.json_encode(songs) and M.json_encode(old.setlist or {}) == M.json_encode({ order = P.order })
  if not audio_changed and same_songs and not opts.force then return true, "Nothing changed since the last sync.", false, P end

  if audio_changed then
    -- 1. the package in a temp folder: setlist.json + a folder per song (song.json + audio)
    local tmp = tmpdir() .. SEP .. "pkg"
    rm_tree(tmp); reaper.RecursiveCreateDirectory(tmp, 0)
    for _, s in ipairs(P.songs) do
      local d = tmp .. SEP .. s.folder
      reaper.RecursiveCreateDirectory(d, 0)
      for layer, src in pairs(s.files) do
        local t = s.song.tracks[layer]
        if not copy_into(src, d .. SEP .. t.file) then P.problems[#P.problems + 1] = s.song.name .. ": could not copy " .. src end
      end
      write_text(d .. SEP .. "song.json", M.json_encode(s.song) .. "\n")
    end
    write_text(tmp .. SEP .. "setlist.json", M.json_encode({ order = P.order, fromReaper = true, audio = P.audiokey }) .. "\n")
    local zip = tmpdir() .. SEP .. "Morthane-Latest.zip"
    if not make_zip(tmp, zip) then return false, "Couldn't make the zip." end
    -- 2. the old Latest becomes the Backup, then the new one goes in (both written in place)
    local latest_zip = apps .. SEP .. "Morthane-Latest.zip"
    if exists(latest_zip) then copy_into(latest_zip, apps .. SEP .. "Morthane-Backup.zip") end
    if not copy_into(zip, latest_zip) then return false, "Couldn't write Morthane-Latest.zip in the Drive folder." end
    os.remove(zip); rm_tree(tmp)
  end

  -- 3. latest.json: what the apps read first (songs + parts + lyrics, and which audio)
  local new = {
    format = 1,
    version = os.time(),
    exported = os.date("!%Y-%m-%dT%H:%M:%SZ"),
    by = (os.getenv("USER") or os.getenv("USERNAME") or "REAPER"),
    audio = P.audiokey,
    zipId = old.zipId, backupId = old.backupId,
    setlist = { order = P.order },
    songs = songs,
    previous = old.version and { version = old.version, exported = old.exported, audio = old.audio, setlist = old.setlist, songs = old.songs } or nil,
  }
  if audio_changed and old.audio and old.audio ~= P.audiokey and new.previous then new.previous.audioInBackup = true end
  write_text(latest_path, M.json_encode(new) .. "\n")
  local msg = #P.songs .. " song(s) synced" .. (audio_changed and " (with audio)" or " (no audio change)") .. "."
  if #P.problems > 0 then msg = msg .. "\n\nCHECK THESE:\n- " .. table.concat(P.problems, "\n- ") end
  return true, msg, audio_changed, P
end

M.APPS_FOLDER = APPS_FOLDER
return M
