module github.com/ditto-assistant/ditto-discord-sidecar

go 1.26.0

require (
	github.com/bwmarrin/discordgo v0.27.0
	github.com/gorilla/websocket v1.5.3
	github.com/refraction-networking/utls v1.8.2
	github.com/zalando/go-keyring v0.2.8
	golang.org/x/net v0.63.0
)

require (
	github.com/andybalholm/brotli v1.0.6 // indirect
	github.com/coder/websocket v1.8.14 // indirect
	github.com/danieljoos/wincred v1.2.3 // indirect
	github.com/godbus/dbus/v5 v5.2.2 // indirect
	github.com/google/uuid v1.6.0 // indirect
	github.com/klauspost/compress v1.17.4 // indirect
	golang.org/x/crypto v0.59.0 // indirect
	golang.org/x/sys v0.50.0 // indirect
	golang.org/x/text v0.44.0 // indirect
)

replace github.com/bwmarrin/discordgo => github.com/beeper/discordgo v0.0.0-20261127141049-82f259474e10
