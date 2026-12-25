# HomeLab Kugel

Ein Sprach-Design für [Kiosk Satellite](https://github.com/jxlarrea/kiosk-satellite): Beim Sprechen erscheint
eine Techno-Kugel im Vollbild. Sie zeigt, ob der Assistent zuhört, nachdenkt oder antwortet, dazu Frage und Antwort.

![Vorschau](assets/kugel.webp)

## Installation

1. **Settings > Plugin Manager**: **Enable Plugins** einschalten.
2. **Add plugin** wählen, die Adresse dieses Repositorys eintragen, **Preview**, dann **Trust and install**.
3. **HomeLab Kugel** einschalten.
4. **Settings > Voice Satellite > Appearance > Assistant 1 skin**: **HomeLab Kugel** wählen.

## Gut zu wissen

- Benötigt Kiosk Satellite 2026.12.27 oder neuer.
- Bei **Overlay mode** „Docked“ erscheint ebenfalls das Vollbild. Theme, Background und Text size wirken nicht.
- Die Anzeige läuft lokal in einer WebView ohne Netz- und Dateizugriff.

## Bauen

`python3 tools/build.py` (Android SDK und JDK nötig). `sdk/` und `tools/` stammen aus
[kiosk-satellite-plugins](https://github.com/jxlarrea/kiosk-satellite-plugins) (Apache-2.0).
