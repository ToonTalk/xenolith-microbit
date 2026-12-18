from microbit import *
import audio
import speech
import os
import random

# Defensive V2 audio synthesis constants
WAVE_SINE = getattr(audio.SoundEffect, 'WAVEFORM_SINE', getattr(audio, 'WAVEFORM_SINE', 1))
WAVE_TRI = getattr(audio.SoundEffect, 'WAVEFORM_TRIANGLE', getattr(audio, 'WAVEFORM_TRIANGLE', 2))
WAVE_SAW = getattr(audio.SoundEffect, 'WAVEFORM_SAWTOOTH', getattr(audio, 'WAVEFORM_SAWTOOTH', 3))
WAVE_NOISE = getattr(audio.SoundEffect, 'WAVEFORM_NOISE', getattr(audio, 'WAVEFORM_NOISE', 5))
FX_NONE = getattr(audio.SoundEffect, 'FX_NONE', getattr(audio, 'FX_NONE', 0))
FX_VIBRATO = getattr(audio.SoundEffect, 'FX_VIBRATO', getattr(audio, 'FX_VIBRATO', 2))
FX_WARBLE = getattr(audio.SoundEffect, 'FX_WARBLE', getattr(audio, 'FX_WARBLE', 3))
SHAPE_CURVE = getattr(audio.SoundEffect, 'SHAPE_CURVE', getattr(audio, 'SHAPE_CURVE', 1))

# Collision-free SAM phoneme inventory
VOWELS = ('IY', 'IH', 'EH', 'AE', 'AA', 'AO', 'OH', 'UH', 'UW', 'ER')
VOICED = ('M', 'N', 'L', 'R', 'W', 'Y', 'V', 'Z')
CRISP = ('S', 'SH', 'F', 'TH', 'K', 'T', 'P')

DATA_FILE = 'xenolith.dat'
SEED_VOCAB = ['MIYAAL', 'ZOHRUWM', 'VAASHIY']
MAX_VOCAB = 8
MODE_NAMES = ('MIMIC', 'HARP', 'SEISM')

# 5x5 Lydian-pentatonic lattice (Hz)
HARP_NOTES = (
    (523, 587, 659, 740, 784),
    (392, 440, 494, 587, 659),
    (294, 330, 370, 440, 494),
    (220, 247, 294, 330, 370),
    (147, 165, 196, 220, 247),
)

u_cur = [0] * 25
u_prev = [0] * 25
u_next = [0] * 25
frame = Image(5, 5)
mic_mute_until = 0


def clamp(v, lo, hi):
    return lo if v < lo else (hi if v > hi else v)


def load_vocab():
    try:
        if DATA_FILE in os.listdir():
            with open(DATA_FILE, 'r') as f:
                lines = [ln.strip() for ln in f.read().split('\n') if ln.strip()]
            if lines:
                return lines[:MAX_VOCAB]
    except Exception as e:
        print('LOAD ERR:', e)
    return list(SEED_VOCAB)


def save_vocab(vocab):
    try:
        with open(DATA_FILE, 'w') as f:
            f.write('\n'.join(vocab[-MAX_VOCAB:]))
    except Exception as e:
        print('SAVE ERR:', e)


def reset_vocab():
    try:
        if DATA_FILE in os.listdir():
            os.remove(DATA_FILE)
    except Exception:
        pass
    vocab = list(SEED_VOCAB)
    save_vocab(vocab)
    return vocab


def play_fx(f0, f1, dur, v0=180, v1=0, wave=WAVE_SINE, fx=FX_NONE, wait=False):
    global mic_mute_until
    try:
        eff = audio.SoundEffect(
            freq_start=clamp(f0, 60, 4000), freq_end=clamp(f1, 60, 4000),
            duration=clamp(dur, 30, 3000), vol_start=clamp(v0, 0, 255),
            vol_end=clamp(v1, 0, 255), waveform=wave, fx=fx, shape=SHAPE_CURVE,
        )
        now = running_time()
        if now + dur + 480 > mic_mute_until:
            mic_mute_until = now + dur + 480
        audio.play(eff, wait=wait)
    except Exception as e:
        print('AUDIO ERR:', e)


def speak_sam(phrase, pitch=64, speed=72, mouth=128, throat=128, sing=False):
    global mic_mute_until
    try:
        audio.stop()
        mic_mute_until = running_time() + 1800
        fn = speech.sing if sing else speech.pronounce
        fn(phrase, pitch=clamp(pitch, 20, 140), speed=clamp(speed, 35, 130),
           mouth=clamp(mouth, 60, 220), throat=clamp(throat, 60, 220))
    except Exception as e:
        print('SPEECH ERR:', e)
    mic_mute_until = running_time() + 550


def inject_wave(x, y, amp):
    idx = clamp(y, 0, 4) * 5 + clamp(x, 0, 4)
    u_cur[idx] = clamp(u_cur[idx] + amp, -120, 120)


def clear_wave():
    for i in range(25):
        u_cur[i] = u_prev[i] = u_next[i] = 0


def step_wave(ax, ay):
    global u_cur, u_prev, u_next
    tx = clamp(ax // 350, -1, 1)
    ty = clamp(ay // 350, -1, 1)
    for y in range(5):
        ym = y - 1 if y > 0 else 0
        yp = y + 1 if y < 4 else 4
        r = y * 5
        for x in range(5):
            xm = x - 1 if x > 0 else 0
            xp = x + 1 if x < 4 else 4
            sx = clamp(x - tx, 0, 4)
            sy = clamp(y - ty, 0, 4)
            nbr = u_cur[r + xm] + u_cur[r + xp] + u_cur[ym * 5 + x] + u_cur[yp * 5 + x]
            adv = u_cur[sy * 5 + sx] - u_cur[r + x]
            u_next[r + x] = clamp(((nbr // 2) - u_prev[r + x] + (adv // 6)) * 82 // 100, -110, 110)
    u_prev, u_cur, u_next = u_cur, u_next, u_prev


def render_wave(hx=-1, hy=-1):
    for y in range(5):
        r = y * 5
        for x in range(5):
            b = min(9, abs(u_cur[r + x]) // 7)
            if x == hx and y == hy and b < 9:
                b = 9
            frame.set_pixel(x, y, b)
    display.show(frame)


def build_word(bursts, peak, dur_ms, ax, ay, mag, light):
    syl = clamp(bursts + (dur_ms // 550), 2, 4)
    v0 = (peak // 18 + abs(ax) // 250) % len(VOWELS)
    parts = []
    for s in range(syl):
        if mag > 35 or (s == 0 and peak > 140):
            c1 = CRISP[(peak + s * 3 + mag) % len(CRISP)]
        else:
            c1 = VOICED[(dur_ms // 40 + s * 2 + abs(ay) // 200) % len(VOICED)]
        parts.append(c1)
        parts.append(VOWELS[(v0 + s * 3 + (light // 32)) % len(VOWELS)])
        if s == syl - 1 or (s % 2 == 1 and mag > 20):
            parts.append(VOICED[(peak + s + mag) % len(VOICED)])
    return ''.join(parts)


def evolve_vocab(vocab, word):
    if word in vocab:
        vocab.remove(word)
    vocab.append(word)
    while len(vocab) > MAX_VOCAB:
        vocab.pop(0)
    save_vocab(vocab)


def speak_modulated(phrase, ax, ay, mag, light, quiet=False):
    mouth = clamp(128 + (ax // 14), 70, 210)
    pitch = clamp(64 - (ay // 18) + (mag // 7), 28, 122)
    speed = clamp(72 - (12 if light < 25 else 0) + (mag // 12), 45, 115)
    throat = clamp(128 + min(mag * 2, 85), 80, 215)
    if quiet:
        pitch = clamp(pitch - 12, 24, 95)
        speed = clamp(speed - 10, 42, 90)
    speak_sam(phrase, pitch=pitch, speed=speed, mouth=mouth, throat=throat)


def sing_phrase(vocab, ax, ay, mag):
    w1 = vocab[-1]
    w2 = vocab[-2] if len(vocab) > 1 else w1
    bp = clamp(72 - (ay // 22) + (mag // 6), 48, 102)
    step = clamp(4 + abs(ax) // 250, 3, 12)
    song = '#%d%s #%d%s' % (bp, w1, clamp(bp + step, 45, 112), w2)
    speak_sam(song, pitch=bp, speed=78, mouth=135, throat=135, sing=True)
    return song


def capture_and_mimic(vocab, noise_floor, light, mag):
    start = last_loud = running_time()
    peak, bursts, in_burst = 0, 1, True
    thresh = noise_floor + 24

    while True:
        now = running_time()
        if now - start > 2200:
            break
        lvl = microphone.sound_level()
        if lvl > peak:
            peak = lvl
        if lvl > thresh:
            last_loud = now
            if not in_burst:
                bursts += 1
                in_burst = True
            inject_wave(random.randint(1, 3), random.randint(1, 3), clamp(lvl // 3, 25, 95))
        elif lvl < noise_floor + 12:
            in_burst = False
        if now - last_loud > 320:
            break
        step_wave(accelerometer.get_x(), accelerometer.get_y())
        render_wave()
        sleep(30)

    dur = running_time() - start
    ax, ay = accelerometer.get_x(), accelerometer.get_y()
    word = build_word(bursts, peak, dur, ax, ay, mag, light)
    evolve_vocab(vocab, word)
    phrase = word + ' ' + vocab[random.randint(0, len(vocab) - 2)] if len(vocab) >= 3 and dur > 550 else word
    print('XENOLITH MIMIC | word=%s | peak=%d | bursts=%d | mag=%d | light=%d | vocab=%d' % (
        phrase, peak, bursts, mag, light, len(vocab)))
    speak_modulated(phrase, ax, ay, mag, light, quiet=(light < 22))
    inject_wave(2, 2, 100)


def render_seism(mic_rel, jerk, mag, light_shift, temp_c, now):
    rows = (clamp(mic_rel // 18, 0, 5), clamp(jerk // 95, 0, 5),
            clamp(mag // 12, 0, 5), clamp(light_shift // 14, 0, 5))
    for y in range(4):
        lit = rows[y]
        for x in range(5):
            frame.set_pixel(x, y, 8 if x < lit else (1 if x == 0 else 0))
    ph = (now // 140) % 8
    pulse = ph if ph < 5 else 8 - ph
    tb = clamp((temp_c - 15) // 3, 2, 9)
    for x in range(5):
        frame.set_pixel(x, 4, tb if x == pulse else 1)
    display.show(frame)


def main():
    bx0 = by0 = bz0 = n0 = 0
    for _ in range(8):
        bx0 += compass.get_x()
        by0 += compass.get_y()
        bz0 += compass.get_z()
        n0 += microphone.sound_level()
        sleep(25)
    bx0, by0, bz0, noise_floor = bx0 // 8, by0 // 8, bz0 // 8, n0 // 8
    light_ema = light0 = display.read_light_level()
    temp_c = temperature()
    vocab = load_vocab()
    mode = 0

    inject_wave(2, 2, 110)
    play_fx(280, 880, 260, v0=150, fx=FX_VIBRATO)
    print('XENOLITH READY | mode=%s | temp=%d | light0=%d | noise0=%d | mag0=%d,%d,%d | vocab=%d' % (
        MODE_NAMES[mode], temp_c, light0, noise_floor, bx0, by0, bz0, len(vocab)))

    loop_idx = ticks = dark_since = last_dream = inv_since = 0
    last_drop = last_harp_ms = last_seism = 0
    last_cell = (-1, -1)
    logo_was = False
    pax, pay, paz = accelerometer.get_x(), accelerometer.get_y(), accelerometer.get_z()
    boot_ms = running_time()
    next_tick = boot_ms + 1500

    while True:
        now = running_time()
        loop_idx += 1
        ax, ay, az = accelerometer.get_x(), accelerometer.get_y(), accelerometer.get_z()
        jerk = abs(ax - pax) + abs(ay - pay) + abs(az - paz)
        pax, pay, paz = ax, ay, az
        mag = (abs(compass.get_x() - bx0) + abs(compass.get_y() - by0) + abs(compass.get_z() - bz0)) // 1000

        if loop_idx % 15 == 0:
            light_ema = (light_ema * 3 + display.read_light_level()) // 4
            temp_c = temperature()

        mic = microphone.sound_level()
        if now > mic_mute_until and mic < noise_floor + 18:
            noise_floor = (noise_floor * 15 + mic) // 16

        if ticks < 5 and now >= next_tick:
            ticks += 1
            next_tick = now + 2000
            print('XENOLITH TICK | t=%d | mode=%s | mic=%d | light=%d | mag=%d | temp=%d' % (
                now, MODE_NAMES[mode], mic, light_ema, mag, temp_c))

        if button_a.is_pressed() and button_b.is_pressed():
            vocab = reset_vocab()
            clear_wave()
            inject_wave(2, 2, 120)
            play_fx(220, 1240, 420, v0=200, wave=WAVE_TRI, fx=FX_VIBRATO, wait=True)
            print('XENOLITH REBIRTH | vocab=%d' % len(vocab))
            button_a.was_pressed()
            button_b.was_pressed()
            sleep(250)
            continue

        if button_b.was_pressed():
            mode = (mode + 1) % 3
            play_fx(330 + mode * 150, 660 + mode * 150, 180, v0=170, wave=WAVE_TRI)
            print('XENOLITH MODE | mode=%s' % MODE_NAMES[mode])
            display.scroll(MODE_NAMES[mode], delay=50)
            clear_wave()
            inject_wave(2, 2, 100)
            last_cell = (-1, -1)
            continue

        if button_a.was_pressed():
            inject_wave(1, 2, 95)
            inject_wave(3, 2, 95)
            print('XENOLITH SING | song=%s' % sing_phrase(vocab, ax, ay, mag))
            continue

        logo_now = pin_logo.is_touched()
        if logo_now and not logo_was:
            play_fx(190, 310, 220, v0=170, v1=20, fx=FX_VIBRATO, wait=True)
            cnt = min(3, len(vocab))
            poem = ' '.join([vocab[(loop_idx + i * 2) % len(vocab)] for i in range(cnt)])
            inject_wave(2, 2, 110)
            print('XENOLITH POEM | phrase=%s' % poem)
            speak_modulated(poem, ax, ay, mag, light_ema, quiet=(light_ema < 25))
        logo_was = logo_now

        if mode == 0:
            if accelerometer.was_gesture('shake'):
                w1 = vocab[random.randint(0, len(vocab) - 1)]
                w2 = vocab[random.randint(0, len(vocab) - 1)]
                hybrid = build_word(2, (len(w1) + len(w2)) * 18 + 60, 450, ax, ay, mag + 25, light_ema)
                evolve_vocab(vocab, hybrid)
                for _ in range(4):
                    inject_wave(random.randint(0, 4), random.randint(0, 4), 85)
                play_fx(400, 1400, 240, v0=190, wave=WAVE_TRI, fx=FX_WARBLE, wait=True)
                print('XENOLITH BREED | word=%s | vocab=%d' % (hybrid, len(vocab)))
                speak_modulated(hybrid, ax, ay, mag, light_ema)
                continue

            if az > 750:
                if inv_since == 0:
                    inv_since = now
                elif now - inv_since > 850:
                    clear_wave()
                    inject_wave(0, 0, -90)
                    inject_wave(4, 4, -90)
                    play_fx(720, 180, 320, v0=180, wave=WAVE_SAW, fx=FX_WARBLE, wait=True)
                    speak_modulated(vocab[0], ax, ay, mag + 30, light_ema)
                    inv_since = now + 2500
            else:
                inv_since = 0

            if now > mic_mute_until and mic > noise_floor + 28:
                capture_and_mimic(vocab, noise_floor, light_ema, mag)
                dark_since = 0
                continue

            if light_ema < 15:
                if dark_since == 0:
                    dark_since = now
                dream_wait = 6000 if light0 >= 20 else 25000
                if now - dark_since > dream_wait and now - last_dream > 22000 and now > mic_mute_until:
                    last_dream = now
                    dw = vocab[random.randint(0, len(vocab) - 1)]
                    inject_wave(2, 2, 65)
                    print('XENOLITH DREAM | word=%s' % dw)
                    speak_modulated(dw, ax, ay, mag, light_ema, quiet=True)
            else:
                dark_since = 0

            if now - last_drop > (1400 if mag < 25 else 750):
                last_drop = now
                inject_wave(random.randint(0, 4), random.randint(0, 4), 55 + min(mag, 45))
            step_wave(ax, ay)
            render_wave()

        elif mode == 1:
            hx = clamp((ax + 700) * 5 // 1400, 0, 4)
            hy = clamp((ay + 700) * 5 // 1400, 0, 4)
            if (hx, hy) != last_cell and now - last_harp_ms > 90:
                last_cell, last_harp_ms = (hx, hy), now
                freq = HARP_NOTES[hy][hx]
                w = WAVE_SAW if mag >= 65 else (WAVE_TRI if mag >= 25 else WAVE_SINE)
                fx = FX_WARBLE if mag >= 65 else (FX_VIBRATO if mag >= 25 else FX_NONE)
                play_fx(freq, freq + mag // 2, clamp(420 - light_ema, 150, 420),
                        v0=clamp(70 + light_ema, 60, 235), wave=w, fx=fx)
                inject_wave(hx, hy, 95)
            if now > mic_mute_until and mic > noise_floor + 38:
                inject_wave(2, 2, 110)
                play_fx(523, 1046, 200, v0=180, fx=FX_VIBRATO)
            step_wave(ax, ay)
            render_wave(hx=hx, hy=hy)

        else:
            lshift = abs(light_ema - light0)
            render_seism(max(0, mic - noise_floor), jerk, mag, lshift, temp_c, now)
            if now - last_seism > 2500 and now > mic_mute_until:
                ev, val = None, 0
                if mag > 45:
                    ev, val = 'MAG', mag
                    play_fx(620, 930, 180, v0=160, wave=WAVE_TRI, fx=FX_WARBLE, wait=True)
                    speak_sam('ZAAVAAR', pitch=78, speed=75)
                elif jerk > 550:
                    ev, val = 'TREMOR', jerk
                    play_fx(180, 95, 220, v0=190, wave=WAVE_NOISE, wait=True)
                    speak_sam('KRUWM', pitch=42, speed=70)
                elif lshift > 45:
                    ev, val = 'LIGHT', lshift
                    play_fx(440, 660, 180, v0=140, wait=True)
                    speak_sam('LIYOH', pitch=86, speed=68)
                if ev is not None:
                    last_seism = now
                    print('XENOLITH SEISM | event=%s | val=%d' % (ev, val))

        sleep(35)


main()
