-- MORTHANE – SYNC CORE (used by "Morthane - Auto sync" and "Morthane - Sync now")
-- REAPER is the master. This turns the open setlist project into what the Morthane apps play:
--   regions  = songs ("Song" or "Song (WIP)")      markers inside a region = parts
--   tracks   = layers (one item per track per song; item/take/track volume = level; mute = layer off)
-- and writes it into the shared Google Drive folder "Morthane Rehearsal" – no zips, plain folders:
--   latest.json                   the setlist: songs, parts, levels, lyrics, and for every layer the stem's
--                                 place in the Drive folder + a fingerprint (apps fetch only changed stems)
--   1 REAPER project/…/Audio/…    the stems themselves (REAPER's own files)
--   2 Backup/previous.json        the version before; stems that are no longer used are copied in here
--   Morthane text.json            lyrics, cue words, notes, and the setlist order chosen in the app
--   Setlist overview.txt          the set in plain text, for anyone without the app
--   3 Inbox/                      drop "Song - LAYER.ext" here: it goes into the project by itself
-- Files are rewritten in place (not deleted and made again), so their Drive links stay the same.

local M = {}
local SEP = package.config:sub(1, 1)
local IS_WIN = reaper.GetOS():find("Win") ~= nil
local IS_MAC = reaper.GetOS():find("OSX") ~= nil or reaper.GetOS():find("mac") ~= nil
local BACKUP_FOLDER = "2 Backup"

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
  if saved ~= "" and exists(saved .. SEP .. "latest.json") then return saved end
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
  -- the setlist order chosen in the app (Morthane text.json "order"), else the timeline
  if text and type(text.order) == "table" and #text.order > 0 then
    local rank = {}
    for i, n in ipairs(text.order) do rank[tostring(n):lower()] = i end
    for i, g in ipairs(regions) do g.t = i; g.r = rank[g.name:gsub("%s*%(WIP%)%s*", ""):gsub("^%s+", ""):gsub("%s+$", ""):lower()] or (1000 + i) end
    table.sort(regions, function(x, y) if x.r ~= y.r then return x.r < y.r end return x.t < y.t end)
  end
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
          local t = { file = layer .. "." .. ext, start = (g.a - pos) + offs, gain_db = (vol > 0) and 20 * math.log(vol, 10) or -60, fp = fingerprint(file) }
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

local function song_table(P)
  local t = {}; for _, s in ipairs(P.songs) do t[s.folder] = s.song end; return t
end

------------------------------------------------------------------ what changed, in words
local function by_name(songs) local t = {}; for _, s in pairs(songs or {}) do t[s.name] = s end; return t end
local function order_names(set, songs) local o = {}; for _, f in ipairs((set or {}).order or {}) do o[#o + 1] = songs[f] and songs[f].name or f end; return o end
local LABEL = { GUITARS = "GUITARS & BASS", INSTRUMENTAL = "BAND NO VOCALS", OTHER = "VIOLIN" }
function M.changes(old, new)
  local out = {}
  local add = function(x) if #out < 30 then out[#out + 1] = x end end
  if not old or not old.songs then return { "First version of the setlist" } end
  local on, nn = order_names(old.setlist, old.songs), order_names(new.setlist, new.songs)
  if table.concat(on, "|") ~= table.concat(nn, "|") then add("Setlist order: " .. table.concat(nn, ", ")) end
  local O, N = by_name(old.songs), by_name(new.songs)
  for _, n in ipairs(nn) do if not O[n] then add("New song: " .. n) end end
  for _, n in ipairs(on) do if not N[n] then add("Removed: " .. n) end end
  for _, n in ipairs(nn) do
    local a, b = O[n], N[n]
    if a and b then
      if math.abs((a.bpm or 0) - (b.bpm or 0)) > 0.01 then add(n .. ": tempo " .. string.format("%g", a.bpm) .. " → " .. string.format("%g", b.bpm)) end
      local pa, pb = {}, {}
      for _, p in ipairs(a.parts or {}) do pa[p.name] = p end
      for _, p in ipairs(b.parts or {}) do pb[p.name] = p end
      local words = false
      for _, p in ipairs(b.parts or {}) do
        local q = pa[p.name]
        if not q then add(n .. ": new part " .. p.name .. " (bar " .. p.bar .. ")")
        else
          if q.bar ~= p.bar then add(n .. ": " .. p.name .. " moved (bar " .. q.bar .. " → " .. p.bar .. ")") end
          if M.json_encode(q.lyrics or {}) ~= M.json_encode(p.lyrics or {}) or (q.cue or "") ~= (p.cue or "") or (q.notes or "") ~= (p.notes or "") then words = true end
        end
      end
      for _, p in ipairs(a.parts or {}) do if not pb[p.name] then add(n .. ": part " .. p.name .. " removed") end end
      if words then add(n .. ": lyrics / cue words / notes updated") end
      for layer, t in pairs(b.tracks or {}) do
        local u, lab = (a.tracks or {})[layer], t.label or LABEL[layer] or layer
        if not u then add(n .. ": new layer " .. lab)
        else
          if u.fp ~= t.fp or u.src ~= t.src then add(n .. ": new " .. lab .. " audio") end
          if math.abs((u.gain_db or 0) - (t.gain_db or 0)) > 0.5 then add(n .. ": " .. lab .. " level " .. string.format("%+.0f", (t.gain_db or 0) - (u.gain_db or 0)) .. " dB") end
          if (u.hide and true or false) ~= (t.hide and true or false) then add(n .. ": " .. lab .. (t.hide and " now starts off" or " now starts on")) end
        end
      end
      for layer, u in pairs(a.tracks or {}) do if not (b.tracks or {})[layer] then add(n .. ": layer " .. (u.label or LABEL[layer] or layer) .. " removed") end end
    end
  end
  if #out == 0 then out[1] = "Small changes" end
  return out
end

-- the set in plain text, for anyone without the app (opens in the Drive app on any phone)
function M.overview(new)
  local L = { "MORTHANE – SETLIST", "Sent from REAPER " .. os.date("%a %d %b %Y %H:%M") .. " by " .. (new.by or "?"), "" }
  for i, f in ipairs(new.setlist.order) do
    local s = new.songs[f]
    if s then
      local mins = math.floor((s.length or 0) / 60)
      L[#L + 1] = string.format("%d. %s%s   %g BPM   %d:%02d", i, s.name, s.unfinished and " (WIP)" or "", s.bpm, mins, math.floor((s.length or 0) - mins * 60))
      for _, p in ipairs(s.parts or {}) do
        L[#L + 1] = string.format("     bar %-4d %s%s", p.bar, p.name, p.cue and ("   (cue: " .. p.cue .. ")") or "")
        for _, l in ipairs(p.lyrics or {}) do if tostring(l):match("%S") then L[#L + 1] = "              " .. l end end
      end
      L[#L + 1] = ""
    end
  end
  return table.concat(L, "\n") .. "\n"
end

------------------------------------------------------------------ write latest.json (+ backup)
local function norm(p) return (p:gsub("\\", "/")) end
local function basename(p) return p:match("([^/\\]+)$") or p end
-- a file's place inside the Drive folder ("1 REAPER project/Morthane Setlist/Audio/x.flac"), or nil
local function rel_to(root, file)
  local r, f = norm(root) .. "/", norm(file)
  if IS_WIN or IS_MAC then if f:lower():sub(1, #r) == r:lower() then return f:sub(#r + 1) end
  elseif f:sub(1, #r) == r then return f:sub(#r + 1) end
  return nil
end

-- write everything; returns ok, message, changed, project
function M.sync(opts)
  opts = opts or {}
  local _, projfn = reaper.EnumProjects(-1, "")
  if projfn == "" then return false, "Save the project first." end
  local projdir = projfn:match("(.*)[/\\]")
  local root = opts.root or M.drive_root(projdir, opts.ask)
  if not root then return false, "No shared Google Drive folder found (\"Morthane Rehearsal\")." end
  local text = M.json_decode(read_all(root .. SEP .. "Morthane text.json") or "") or {}
  local P = M.read_project(text)
  -- every stem must live inside the Drive folder, else the others can't get it
  for _, s in ipairs(P.songs) do
    for layer, file in pairs(s.files) do
      local t = s.song.tracks[layer]
      local rel = rel_to(root, file)
      if not rel then
        local dst = projdir .. SEP .. "Audio" .. SEP .. basename(file)
        reaper.RecursiveCreateDirectory(projdir .. SEP .. "Audio", 0)
        if not exists(dst) then copy_into(file, dst) end
        rel = rel_to(root, dst)
        P.problems[#P.problems + 1] = s.song.name .. ": " .. basename(file) .. " was outside the Drive folder – copied into the project's Audio folder (use File > Save project as… with 'Copy all media' so REAPER uses it too)"
      end
      t.src = rel
    end
  end
  local latest_path = root .. SEP .. "latest.json"
  local old_txt = read_all(latest_path)
  local old = M.json_decode(old_txt or "") or {}
  local songs = song_table(P)
  if not opts.force and old.songs and M.json_encode(old.songs) == M.json_encode(songs)
     and M.json_encode(old.setlist or {}) == M.json_encode({ order = P.order }) then
    return true, "Nothing changed since the last sync.", false, P
  end
  -- the backup: the version before, and the stems it used that are no longer used
  if old_txt and old.songs then
    local bdir = root .. SEP .. BACKUP_FOLDER
    reaper.RecursiveCreateDirectory(bdir, 0)
    local now = {}
    for _, s in pairs(songs) do for _, t in pairs(s.tracks or {}) do if t.src then now[t.src] = t.fp end end end
    for _, s in pairs(old.songs) do
      for _, t in pairs(s.tracks or {}) do
        if t.src and now[t.src] == nil then
          local f = root .. SEP .. t.src:gsub("/", SEP)
          if exists(f) then copy_into(f, bdir .. SEP .. basename(t.src)) end
        end
      end
    end
    write_text(bdir .. SEP .. "previous.json", old_txt)
  end
  local new = {
    format = 2,
    changes = nil,
    version = os.time(),
    exported = os.date("!%Y-%m-%dT%H:%M:%SZ"),
    by = (os.getenv("USER") or os.getenv("USERNAME") or "REAPER"),
    setlist = { order = P.order },
    songs = songs,
  }
  new.changes = M.changes(old, new)
  write_text(latest_path, M.json_encode(new) .. "\n")
  write_text(root .. SEP .. "Setlist overview.txt", M.overview(new))
  local msg = #P.songs .. " song(s) synced."
  if #P.problems > 0 then msg = msg .. "\n\nCHECK THESE:\n- " .. table.concat(P.problems, "\n- ") end
  return true, msg, true, P
end

------------------------------------------------------------------ the Inbox
-- Files in "Morthane Rehearsal/3 Inbox" named "Song - LAYER.ext" (e.g. "Fake World - DRUMS.flac") go into the
-- project: into the Audio folder, onto that layer's track in that song (same place in time). The stem they
-- replace is kept in "2 Backup". Returns how many went in, and a list of messages.
M.INBOX = "3 Inbox"
function M.inbox_files(root)
  local dir, out, i = root .. SEP .. M.INBOX, {}, 0
  while true do
    local f = reaper.EnumerateFiles(dir, i); if not f then break end
    if not f:match("^%.") and not f:match("%.part$") and not f:match("%.tmp$") and f:match("%.[%w]+$") then out[#out + 1] = f end
    i = i + 1
  end
  return out, dir
end
local function find_region(title)
  local _, nmark, nrgn = reaper.CountProjectMarkers(0)
  local want = title:lower():gsub("%s*%(wip%)%s*", ""):gsub("^%s+", ""):gsub("%s+$", "")
  for i = 0, nmark + nrgn - 1 do
    local _, isrgn, pos, rend, name = reaper.EnumProjectMarkers3(0, i)
    if isrgn and name:lower():gsub("%s*%(wip%)%s*", ""):gsub("^%s+", ""):gsub("%s+$", "") == want then return pos, rend, name end
  end
end
local function find_track(words, layer)
  local n = reaper.CountTracks(0)
  for i = 0, n - 1 do local tr = reaper.GetTrack(0, i); local _, nm = reaper.GetTrackName(tr); if nm:upper() == words:upper() then return tr end end
  for i = 0, n - 1 do local tr = reaper.GetTrack(0, i); local _, nm = reaper.GetTrackName(tr); if layer_of(nm) == layer then return tr end end
end
function M.import_inbox(root, projdir)
  local files, dir = M.inbox_files(root)
  local msgs, n = {}, 0
  local audio = projdir .. SEP .. "Audio"; reaper.RecursiveCreateDirectory(audio, 0)
  for _, f in ipairs(files) do
    local title, words = f:match("^(.-)%s+%-%s+(.+)%.[%w]+$")
    local a, b, rname
    if title then a, b, rname = find_region(title) end
    if not title then msgs[#msgs + 1] = f .. ": left in the Inbox – name it \"Song - LAYER.ext\", e.g. \"Fake World - DRUMS.flac\""
    elseif not a then msgs[#msgs + 1] = f .. ": left in the Inbox – no song called \"" .. title .. "\" in the project"
    else
      local layer = layer_of(words) or "OTHER"
      local tr = find_track(words, layer)
      if not tr then
        reaper.InsertTrackAtIndex(reaper.CountTracks(0), true); tr = reaper.GetTrack(0, reaper.CountTracks(0) - 1)
        reaper.GetSetMediaTrackInfo_String(tr, "P_NAME", words:upper(), true)
      end
      local dst = audio .. SEP .. f
      if exists(dst) then reaper.RecursiveCreateDirectory(root .. SEP .. BACKUP_FOLDER, 0); copy_into(dst, root .. SEP .. BACKUP_FOLDER .. SEP .. f) end
      if copy_into(dir .. SEP .. f, dst) then
        local item
        for ii = 0, reaper.CountTrackMediaItems(tr) - 1 do
          local it = reaper.GetTrackMediaItem(tr, ii)
          local p, l = reaper.GetMediaItemInfo_Value(it, "D_POSITION"), reaper.GetMediaItemInfo_Value(it, "D_LENGTH")
          if p < b and p + l > a then item = it; break end
        end
        local src = reaper.PCM_Source_CreateFromFile(dst)
        local take
        if item then
          take = reaper.GetActiveTake(item)
          if take then reaper.SetMediaItemTake_Source(take, src) else take = reaper.AddTakeToMediaItem(item); reaper.SetMediaItemTake_Source(take, src) end
        else
          item = reaper.AddMediaItemToTrack(tr); reaper.SetMediaItemInfo_Value(item, "D_POSITION", a)
          take = reaper.AddTakeToMediaItem(item); reaper.SetMediaItemTake_Source(take, src)
        end
        local pos = reaper.GetMediaItemInfo_Value(item, "D_POSITION")
        local len = reaper.GetMediaSourceLength(src) - reaper.GetMediaItemTakeInfo_Value(take, "D_STARTOFFS")
        if len and len > 0 then reaper.SetMediaItemInfo_Value(item, "D_LENGTH", math.min(len, b - pos)) end   -- never into the next song
        reaper.GetSetMediaItemTakeInfo_String(take, "P_NAME", f, true)
        os.remove(dir .. SEP .. f)
        n = n + 1; msgs[#msgs + 1] = rname .. ": " .. f .. " → track " .. select(2, reaper.GetTrackName(tr))
      else msgs[#msgs + 1] = f .. ": could not copy it into the project" end
    end
  end
  if n > 0 then reaper.Main_OnCommand(40047, 0); reaper.UpdateArrange() end      -- build any missing peaks, redraw
  return n, msgs
end

M.BACKUP_FOLDER = BACKUP_FOLDER
return M
