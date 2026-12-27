--!strict
-- File d'événements plafonnée : au-delà de `max`, les plus anciens sont jetés et comptés dans `dropped`.
local Queue = {}
Queue.__index = Queue

export type Queue = typeof(setmetatable({} :: { items: { any }, max: number, dropped: number }, Queue))

function Queue.new(max: number): Queue
	assert(type(max) == "number" and max > 0, "Queue.new: max must be > 0")
	return setmetatable({ items = {}, max = max, dropped = 0 }, Queue)
end

local function trim(self: Queue)
	local extra = #self.items - self.max
	if extra > 0 then
		self.items = table.move(self.items, extra + 1, #self.items, 1, {})
		self.dropped += extra
	end
end

function Queue.push(self: Queue, event: any)
	table.insert(self.items, event)
	trim(self)
end

-- Retire et renvoie jusqu'à `n` événements, les plus anciens d'abord.
function Queue.take(self: Queue, n: number): { any }
	local count = math.min(n, #self.items)
	local out = table.move(self.items, 1, count, 1, {})
	self.items = table.move(self.items, count + 1, #self.items, 1, {})
	return out
end

-- Remet en tête un lot qui n'a pas pu partir (avant les événements arrivés depuis).
function Queue.unshift(self: Queue, events: { any })
	self.items = table.move(self.items, 1, #self.items, #events + 1, table.move(events, 1, #events, 1, {}))
	trim(self)
end

function Queue.size(self: Queue): number
	return #self.items
end

return Queue
