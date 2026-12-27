--!strict
-- Enregistreur de sessions pour le tableau de bord « Pouls ».
-- Côté serveur uniquement. Ne bloque jamais le jeu : tout appel réseau est protégé et différé.
--
--   local Analytics = require(game.ServerScriptService.PoulsAnalytics)
--   Analytics.start({ endpoint = "https://…/ingest", gameId = "my-game", key = "…" })
--   Analytics.playerReady(player, isNewProfile)          -- quand le profil est chargé
--   Analytics.playerReady(player)                        -- jeu sans sauvegarde : le module retient lui-même qui est déjà venu
--   Analytics.purchase(player, "product", productId, robux, purchaseId) -- après un achat validé

local HttpService = game:GetService("HttpService")
local LocalizationService = game:GetService("LocalizationService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")

local Device = require(script.Device)
local Queue = require(script.Queue)

local Analytics = {}

local SEEN_STORE = "PoulsAnalyticsSeen"

export type Config = { endpoint: string, gameId: string, key: string, studio: boolean?, interval: number? }

type Join = { ts: number, country: string?, isNew: boolean?, ready: boolean?, started: boolean, device: string?, deviceSent: boolean }

local MAX_QUEUE = 5000
local BATCH = 500
local COUNTRY_WAIT = 5

local config: Config? = nil
local queue = Queue.new(MAX_QUEUE)
local joins: { [Player]: Join } = {}
local flushing = false

local function serverId(): string
	return if game.JobId ~= "" then game.JobId else "studio"
end

local function emitStart(player: Player, join: Join)
	if join.started then
		return
	end
	join.started = true
	queue:push({ t = "start", u = player.UserId, ts = join.ts, new = join.isNew == true, country = join.country or "??" })
	if join.device and not join.deviceSent then
		join.deviceSent = true
		queue:push({ t = "device", u = player.UserId, device = join.device })
	end
end

local function emitEnd(player: Player)
	local join = joins[player]
	if not join then
		return
	end
	emitStart(player, join)
	queue:push({ t = "end", u = player.UserId, ts = os.time() })
	joins[player] = nil
end

local function onJoin(player: Player)
	if joins[player] then
		return
	end
	local join: Join = { ts = os.time(), started = false, deviceSent = false }
	joins[player] = join
	task.spawn(function()
		local ok, code = pcall(function()
			return LocalizationService:GetCountryRegionForPlayerAsync(player)
		end)
		join.country = if ok and type(code) == "string" and #code > 0 then code else "??"
	end)
end

-- Envoie la file par lots. Un lot refusé est remis en tête et réessayé au prochain passage.
function Analytics.flush()
	local cfg = config
	if not cfg or flushing then
		return
	end
	flushing = true
	while queue:size() > 0 or queue.dropped > 0 do
		local events = queue:take(BATCH)
		local dropped = queue.dropped
		local ok, res = pcall(function()
			return HttpService:RequestAsync({
				Url = cfg.endpoint,
				Method = "POST",
				Headers = { ["Content-Type"] = "application/json", ["x-game-key"] = cfg.key },
				Body = HttpService:JSONEncode({
					game = cfg.gameId,
					server = serverId(),
					version = game.PlaceVersion,
					sent = os.time(),
					dropped = dropped,
					events = events,
				}),
			})
		end)
		if ok and res.Success then
			queue.dropped -= dropped
		else
			queue:unshift(events)
			break
		end
	end
	flushing = false
end

function Analytics.start(cfg: Config)
	if config then
		return
	end
	assert(RunService:IsServer(), "Analytics.start must run on the server")
	if RunService:IsStudio() and not cfg.studio then
		return
	end
	if type(cfg.endpoint) ~= "string" or type(cfg.gameId) ~= "string" or type(cfg.key) ~= "string" then
		warn("[Analytics] configuration incomplète, enregistreur désactivé")
		return
	end
	config = cfg

	local remote = ReplicatedStorage:FindFirstChild("AnalyticsDevice")
	if not remote then
		local r = Instance.new("RemoteEvent")
		r.Name = "AnalyticsDevice"
		r.Parent = ReplicatedStorage
		remote = r
	end
	(remote :: RemoteEvent).OnServerEvent:Connect(function(player, info)
		local join = joins[player]
		if not join or join.device then
			return
		end
		join.device = Device.classify(info)
		if join.started and not join.deviceSent then
			join.deviceSent = true
			queue:push({ t = "device", u = player.UserId, device = join.device })
		end
	end)

	Players.PlayerAdded:Connect(onJoin)
	Players.PlayerRemoving:Connect(emitEnd)
	for _, p in Players:GetPlayers() do
		onJoin(p)
	end

	task.spawn(function()
		while true do
			task.wait(cfg.interval or 60)
			queue:push({ t = "hb", ts = os.time(), players = #Players:GetPlayers() })
			Analytics.flush()
		end
	end)

	game:BindToClose(function()
		for _, p in Players:GetPlayers() do
			emitEnd(p)
		end
		Analytics.flush()
	end)
end

-- Première visite selon un marqueur DataStore propre au module. En cas d'erreur : considéré comme revenant.
local function firstVisit(player: Player): boolean
	local ok, wasSeen = pcall(function()
		local store = game:GetService("DataStoreService"):GetDataStore(SEEN_STORE)
		local before = nil
		store:UpdateAsync("u" .. player.UserId, function(old)
			before = old
			return if old == nil then os.time() else nil
		end)
		return before ~= nil
	end)
	return ok and not wasSeen
end

-- À appeler quand le profil du joueur est chargé. `isNew` = profil créé à l'instant.
-- Sans `isNew` (jeu sans sauvegarde), le module décide avec son propre marqueur.
function Analytics.playerReady(player: Player, isNew: boolean?)
	local join = joins[player]
	if not config or not join or join.started or join.ready then
		return
	end
	join.ready = true
	task.spawn(function()
		if isNew == nil then
			isNew = firstVisit(player)
		end
		join.isNew = isNew
		local waited = 0
		while join.country == nil and waited < COUNTRY_WAIT and joins[player] == join do
			waited += task.wait(0.25)
		end
		if joins[player] == join then
			emitStart(player, join)
		end
	end)
end

-- À appeler après un achat validé (ProcessReceipt réussi, pass acheté, cadeau payé par `player`).
function Analytics.purchase(player: Player, kind: "product" | "pass", itemId: number, robux: number, purchaseId: string?)
	if not config or (kind ~= "product" and kind ~= "pass") or type(itemId) ~= "number" or type(robux) ~= "number" then
		return
	end
	queue:push({ t = "buy", u = player.UserId, ts = os.time(), kind = kind, item = itemId, robux = robux, id = purchaseId })
end

return Analytics
