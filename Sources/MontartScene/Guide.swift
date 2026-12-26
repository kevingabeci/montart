// How to write a film script, for the agent that writes them and for the person who wants to know.
import Foundation

public enum Guide {
    public static let topics = ["start", "drawing", "motion", "kit", "3d", "simulation", "sound", "footage", "craft", "examples"] + Examples.all.map { "example:\($0.name)" }

    public static func text(_ topic: String) -> String? {
        if topic.hasPrefix("example:") { return Examples.all.first { "example:\($0.name)" == topic }.map { "\($0.title). \($0.about)\n\n\($0.script)" } }
        switch topic {
        case "start": return start
        case "drawing": return drawing
        case "motion": return motion
        case "kit": return Kit.guide
        case "3d": return Solid.guide + "\n\n" + Tracer.guide
        case "simulation": return Sims.guide
        case "sound": return Synth.guide
        case "footage": return Footage.guide
        case "craft": return craft
        case "examples": return Examples.all.map { "example:\($0.name): \($0.title). \($0.about)" }.joined(separator: "\n")
        default: return nil
        }
    }

    static let start = """
    A film is a script in JavaScript. It is read once; then draw(t) is asked for every frame, t in seconds, in any order. The same t must always give the same picture: no counters kept between frames. There is no clock, no net and no files but the ones given.

    film({ size: [1920, 1080], fps: 30, length: 8, tempo: 120, background: '#0b0b0d' });   // [1080, 1920] for tall. shutter: 0.5, taps: 8 adds motion blur; loop: true has the end checked against the start
    const accent = color('accent', '#ff6a5c');      // a setting the person can change; also number(name, value, low, high), choice(name, value, list), words(name, value)
    cut(3);                                           // the picture changes at once here
    sound.impact({ at: beat(4) });                    // sounds, 3D shapes and simulations are made at the top, not in draw
    draw(t => {
      text('Hello', { y: 540, size: 200, reveal: { how: 'rise', k: ramp(t, 0.2, 1.1, 0, 1, 'linear') } });
      rect({ y: 680, w: ramp(t, 0.6, 1.4, 0, 600), h: 8, round: 4, fill: accent });
    });

    Places are pixels from the top left, and x, y is the MIDDLE of a thing. W and H are the width and height, FPS and LENGTH the rest. What is drawn later lies in front.
    Topics of this guide: drawing, motion, kit (ready-made titles, charts, screens, cursors, transitions, characters), 3d, simulation, sound, footage (videos, tracking, steadying, cutting out, colour tables, shaders), craft (how to make it good), examples, example:<name>.
    Read craft, kit and one example before writing the first script. Work like this: write, see_scene, mend, check_scene, mend, then show the person, and make_scene when they are happy.
    """
    static let drawing = """
    Every thing takes: x, y (its middle), turn (degrees), scale, scaleX, scaleY, skew, opacity 0..1, fill, stroke with width, and, done to the finished thing: blur (pixels), blurAngle, glow (pixels, or {size, strength, color}), shadow (pixels, or {size, x, y, color}), mix ('add' 'screen' 'multiply' 'overlay' 'soft' 'difference' 'darken' 'lighten' 'dodge' 'burn'), tint, effects: [...]. loose: true tells the checks that it may leave the picture or cross words.
    rect({ w, h, round })   circle({ r })   ellipse({ w, h })   star({ points, r, inner })
    path(d, { ... }) where d is an SVG outline or a list of [x, y]; smooth: true bends through the points, closed: true, trim: [from, to] 0..1 draws part of it, dash: [on, off], dashAt, cap, join, even: true for holes
    line([x, y], [x, y], { stroke, width, trim })   dots([[x, y, r, opacity], ...], { fill })
    text(s, { size, weight 100..900, font: 'sans' 'round' 'serif' 'mono' or a family name, italic, align 'left' 'right' (x is then that edge), wrap: width at which lines break, leading, spacing, hot: [word numbers], hotFill, wave: { t, size, speed, spread }, reveal: { how, by: 'letter' 'word' 'line' 'all', k: 0..1, overlap } })
      how: fade rise drop pop zoom spin slide flip type scatter. measure(s, { size, ... }) gives { w, h }.
    image('m1', { w, h, round, fit: 'cover' })   video('m2', { t: seconds of it, w, h, round, fit })
    group({ x, y, scale, turn, opacity, blur, glow, clip: { x, y, w, h, round }, ... }, () => { things placed from its middle })
    mask(() => shape, () => { what is seen through it }, { maskOut: true to cut it out instead })
    camera({ x, y, zoom, turn }, () => { ... }) looks at x, y of the drawing
    Colours: '#rrggbb', '#rrggbbaa', linear([...], angle, stops), radial([...], { x, y, r }), sweep([...], angle). hue(0..1, s, l), blend(a, b, k), fade(color, opacity).
    effects, each { kind, ... }: grade { saturation, contrast, brightness, warmth } bloom { size, amount } pixels { size } halftone { size } grain { amount, t } vignette { amount, size } split { size, angle } rays { x, y, size } bulge { x, y, size, amount } twirl { size, angle } ripple { x, y, t, speed, size } posterize { levels } mono { amount } invert edges { amount }
    """
    static let motion = """
    ramp(t, from, to, a, b, ease) goes from a to b between two times and rests before and after. a and b may be lists.
    Eases: snap (arrives and settles, the default), whip (moves the eye), glide, leave (goes out), both, in, out, fall, back, soft, bounce, elastic, linear; ease.curve(x1, y1, x2, y2), ease.steps(n).
    spring(t, from, a, b, { period: 0.45, calm: 0.55 }) overshoots; calm 1 does not.   key(t, [[0, a], [1, b, 'whip'], ...])
    show(t, from, to, inFor, outFor) is 0, then 1, then 0.   each(list or n, late, (item, delay, i) => ...) staggers.
    beat(n), bar(n), pulse(t, everyBeats) keep to the tempo.   onTwos(t) holds drawings, twelve a second.   shake(t, size, speed) gives [x, y].
    wave(t, every, low, high), noise(x, y, z) 0..1, random(seed) gives r(), r(high), r(low, high), r.pick(list), r.shuffle(list), r.gauss().
    mix(a, b, k), map(x, a, b, c, d), clamp(x), rad(degrees), TAU.
    """
    static let craft = """
    Decide first: the one thing the viewer should feel or know, the last picture, and one art direction (two or three colours, one or two fonts, one kind of movement). Then the beats.
    Open on something that moves or a question within half a second. One idea at a time. The eye goes to what moves, to the largest contrast and to faces; let only one of them compete.
    Set a tempo, and put cuts, arrivals and hits on beats. The sound lands on the same frame as the picture that causes it.
    Things arrive with snap or spring in 0.3 to 0.6 seconds, leave with leave in 0.2 to 0.3, and big moves use whip. Stagger by 0.03 to 0.08. Almost nothing moves linearly. Nothing simply appears.
    After the last word has settled hold it for at least 0.6 seconds, or its number of words / 3.5.
    Type: large (a headline is 120 to 280 on 1080 lines, small print never under 32), few words, tight spacing, strong differences of size and weight. Keep 5 percent free at the edges, 12 percent at top and bottom of tall films.
    Give flat pictures depth: a slow push of the camera, layers that move at different speeds, light, a little grain. Leave space empty on purpose.
    Avoid: everything centred in every shot, purple to blue gradients, glowing outlines everywhere, all things moving at once, a bounce on everything, tiny grey text, a fade in place of an idea.
    3D is for objects, light and material; keep type and charts flat and sharp. Try a 3D shot with samples: 16 first.
    Look at the sheet, then at the hard moments one by one. If a frame would not make a good poster, mend it.
    """
}
