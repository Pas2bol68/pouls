--!strict
-- Classe l'appareil d'un joueur à partir de ce que son client a signalé.
local Device = {}

export type Info = { preferredInput: string?, tenFoot: boolean?, viewport: Vector2? }

-- "console" si interface TV ; écran tactile : "phone" si le plus petit côté < 600, sinon "tablet" ; sinon "desktop".
function Device.classify(info: any): string
	if type(info) ~= "table" then
		return "unknown"
	end
	if info.tenFoot == true then
		return "console"
	end
	local input = info.preferredInput
	if type(input) ~= "string" then
		return "unknown"
	end
	if input == "Touch" then
		local v = info.viewport
		if typeof(v) ~= "Vector2" then
			return "unknown"
		end
		return if math.min(v.X, v.Y) < 600 then "phone" else "tablet"
	end
	return "desktop"
end

return Device
