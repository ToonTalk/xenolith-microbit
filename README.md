# XENOLITH — BBC micro:bit V2 Acoustic-Magnetic Vocal Symbiote

**XENOLITH** turns a BBC micro:bit V2 into a living acoustic-magnetic vocal symbiote backed by a real-time 2D damped wave-equation fluid simulation on the 5×5 grayscale LED matrix (`0`–`9` brightness).

- **Live Web Simulator & One-Click Flasher:** https://toontalk.github.io/xenolith-microbit/
- **Direct Firmware Image:** [`xenolith-v2.hex`](xenolith-v2.hex) (flash via the **Flash to micro:bit** WebUSB button in Chrome/Edge, or drag-and-drop onto the `MICROBIT` USB drive)
- **MicroPython Source:** [`main.py`](main.py)

## Installing on a BBC micro:bit V2

1. **Directly from the Web Page (Chrome / Edge / Opera):**
   - Plug in your micro:bit V2 over USB and open https://toontalk.github.io/xenolith-microbit/.
   - Click **Flash to micro:bit** and pick your BBC micro:bit in the browser's WebUSB prompt.
   - Once flashed, the real micro:bit's live serial telemetry streams straight into the page's serial monitor (`[HW] ...`).
2. **Drag-and-Drop Fallback (any browser):**
   - Click **Download .hex** (or copy [`xenolith-v2.hex`](xenolith-v2.hex)) onto the `MICROBIT` USB drive.

## Modes & Controls

Press **Button B** to cycle through three modes:

1. **`MIMIC`** *(Default)* — Speak, clap, or hum near the microphone. Your voice ripples across the 5×5 fluid tank and is translated—together with tilt, magnetic flux, and shadow—into a new alien phoneme word via the micro:bit V2's SAM speech synthesizer (`speech.pronounce`), saved persistently to `xenolith.dat`.
   - **Tilt** to bend vocal tract formants (`mouth`, `pitch`, `speed`) and slosh fluid waves.
   - **Magnet / Metal nearby** adds throatiness, shimmer, and faster fluid droplets (using raw `compass.get_x/y/z()` with no calibration screen).
   - **Cover the LEDs in shadow** for quiet nocturnal dream murmurs.
   - **Shake** to cross-breed a hybrid word; **flip upside-down** to collapse the tank.
2. **`HARP`** *(Gravity-Magnetic 2D Wave Organ)* — Tilt to glide a glowing cursor across a 5×5 Lydian-pentatonic lattice (`147 Hz`–`784 Hz`). Magnetism morphs the oscillator waveform (`Sine` → `Triangle` → `Sawtooth`) and vibrato/warble; shadow acts as an optical expression pedal.
3. **`SEISM`** *(Invisible Room Weather Visualizer)* — Live 5-row field meter for Sound, Tremor/Jerk, Magnetic Anomaly, Light Shift, and Thermal Pulse. Sudden spikes chime and whisper an alien weather word.

### Universal Controls
- **Gold Touch Logo (`pin_logo`)**: Vibrato purr + recites a generative multi-word poem from stored vocabulary.
- **Button A**: Sings the latest learned words melodically (`speech.sing()`).
- **Button B**: Cycles `MIMIC` → `HARP` → `SEISM`.
- **Buttons A + B**: Resets `xenolith.dat` to the newborn 3-word dialect (`MIYAAL`, `ZOHRUWM`, `VAASHIY`).

## Rebuilding the `.hex` Locally

```bash
npm install
node build_hex.mjs
```

`build_hex.mjs` fetches the official `micropython-microbit-v2` release firmware on first run and bundles `main.py` into `xenolith-v2.hex` via `@microbit/microbit-fs`.
