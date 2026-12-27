-- Tests de Analytics.Queue (t.subject = module testé, t.test, t.expect).
return function(t)
	local Queue = t.subject -- le module Queue sous test
	local expect = t.expect

	-- Garde les plus récents au-delà du plafond et compte les jetés.
	t.test("drops oldest beyond max and counts dropped", function()
		local q = Queue.new(3)
		for i = 1, 5 do q:push(i) end
		expect.equal(q:size(), 3)
		expect.equal(q.dropped, 2)
		expect.deepEqual(q:take(10), { 3, 4, 5 })
	end)

	-- take retire les plus anciens d'abord et laisse le reste.
	t.test("take returns oldest first", function()
		local q = Queue.new(10)
		for i = 1, 4 do q:push(i) end
		expect.deepEqual(q:take(2), { 1, 2 })
		expect.deepEqual(q:take(5), { 3, 4 })
		expect.equal(q:size(), 0)
	end)

	-- Un lot remis en tête repart avant les événements arrivés depuis.
	t.test("unshift restores failed batch first", function()
		local q = Queue.new(10)
		q:push("a"); q:push("b")
		local batch = q:take(2)
		q:push("c")
		q:unshift(batch)
		expect.deepEqual(q:take(10), { "a", "b", "c" })
	end)

	-- Remettre un lot dans une file presque pleine respecte le plafond.
	t.test("unshift respects max", function()
		local q = Queue.new(3)
		q:push(1); q:push(2); q:push(3)
		q:unshift({ "x", "y" })
		expect.equal(q:size(), 3)
		expect.equal(q.dropped, 2)
	end)

	-- Une file vide se vide sans erreur.
	t.test("take on empty queue returns empty list", function()
		expect.deepEqual(Queue.new(2):take(5), {})
	end)
end
