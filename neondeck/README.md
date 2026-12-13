# Neon Deck

Willem's Stream Deck + plugin for his Windows PC: couch/desk (TV) mode, sound devices and per-app volume,
gaming stats with FPS, Steam, Bambu Lab P2S status, media and Windows extras, Xbox controller combos and couch mouse.

- Install: download `Neon-Deck.streamDeckPlugin` from the newest `neondeck-v…` release and double-click it.
- Put **Neon Key** on all 8 keys and **Neon Dial** on all 4 dials.
- Settings: press SETUP on the deck, or open http://127.0.0.1:7790
- Settings are stored in `%APPDATA%\NeonDeck` and survive updates.

This lives on the `neondeck` branch only; the Morthane builds on `main` are not affected.
To publish a new version: raise `Version` in `com.sparklesum.neondeck.sdPlugin/manifest.json` and push to `neondeck`.
