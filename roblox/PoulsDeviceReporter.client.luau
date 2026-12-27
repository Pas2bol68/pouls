-- LocalScript à placer dans StarterPlayer > StarterPlayerScripts.
-- Signale une fois au serveur le type d'appareil (pour les filtres du tableau de bord).
local GuiService = game:GetService("GuiService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local UserInputService = game:GetService("UserInputService")

local remote = ReplicatedStorage:WaitForChild("AnalyticsDevice", 60)
if not remote then
	return
end
local camera = workspace.CurrentCamera
while not camera or camera.ViewportSize.X <= 1 do
	task.wait(0.5)
	camera = workspace.CurrentCamera
end
task.wait(2) -- laisse PreferredInput se stabiliser après la première entrée
remote:FireServer({
	preferredInput = UserInputService.PreferredInput.Name,
	tenFoot = GuiService:IsTenFootInterface(),
	viewport = camera.ViewportSize,
})
