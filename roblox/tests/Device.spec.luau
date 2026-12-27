-- Tests de Analytics.Device (t.subject = module testé, t.test, t.expect).
return function(t)
	local Device = t.subject -- le module Device sous test
	local expect = t.expect

	-- Interface TV = console, quelle que soit l'entrée.
	t.test("ten-foot interface is console", function()
		expect.equal(Device.classify({ preferredInput = "Gamepad", tenFoot = true, viewport = Vector2.new(1920, 1080) }), "console")
	end)

	-- Tactile avec petit écran = téléphone.
	t.test("touch with small viewport is phone", function()
		expect.equal(Device.classify({ preferredInput = "Touch", tenFoot = false, viewport = Vector2.new(844, 390) }), "phone")
	end)

	-- Tactile avec grand écran = tablette.
	t.test("touch with large viewport is tablet", function()
		expect.equal(Device.classify({ preferredInput = "Touch", tenFoot = false, viewport = Vector2.new(1180, 820) }), "tablet")
	end)

	-- Clavier et souris = PC.
	t.test("keyboard and mouse is desktop", function()
		expect.equal(Device.classify({ preferredInput = "KeyboardAndMouse", tenFoot = false, viewport = Vector2.new(1920, 1080) }), "desktop")
	end)

	-- Données invalides envoyées par un client = inconnu, sans erreur.
	t.test("invalid info is unknown", function()
		expect.equal(Device.classify("hack"), "unknown")
		expect.equal(Device.classify({ preferredInput = 5 }), "unknown")
		expect.equal(Device.classify({ preferredInput = "Touch", viewport = "big" }), "unknown")
	end)
end
