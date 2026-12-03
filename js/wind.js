/* Cascade Lines — wind.
 *
 * One global wind, so the snowfall, the clothing and anything added later all
 * agree about which way it is blowing. Speed comes from the weather setting;
 * the direction wanders and gusts rather than holding still, because a steady
 * wind reads as no wind at all.
 */
(function () {
  'use strict';
  const G = window.G, T = window.THREE;

  const Wind = (G.Wind = {
    base: 2.4,          /* m/s, from the weather */
    dir: 0.7,           /* radians, world heading the wind blows TOWARD */
    gust: 1,            /* current multiplier */
    v: new T.Vector3(), /* world velocity of the air */

    /* Called whenever the sky is (re)built. */
    fromSky(sky) {
      this.base = 1.6 + (sky && sky.wind != null ? sky.wind : 0.4) * 5.6;
      return this;
    },

    /* Safe to call from anywhere, as often as you like: the first call in a
       frame does the work and the rest are free. The cloth asks for the wind
       before it moves, and so does the snowfall, and neither should have to
       know which of them runs first. */
    step(t) {
      if (t === this.lastT) return this.v;
      this.lastT = t;
      /* Two slow waves and one fast one: never quite the same gust twice, and
         never a sawtooth. The fast term only bites in a real blow. */
      const hard = G.clamp((this.base - 4) / 14, 0, 1);
      this.gust = 1 + 0.3 * Math.sin(t * 0.37) + 0.18 * Math.sin(t * 0.91 + 1.7)
        + hard * (0.34 * Math.sin(t * 2.3 + 0.6) + 0.2 * Math.sin(t * 3.7));
      const d = this.dir + 0.22 * Math.sin(t * 0.19) + 0.1 * Math.sin(t * 0.53 + 2.1);
      const s = this.base * this.gust;
      this.v.set(Math.sin(d) * s, 0, Math.cos(d) * s);
      return this.v;
    },

    /* What the rider feels: the air's motion minus their own. This is what
       actually moves clothing - stand still in a gale and it flaps, bomb a run
       on a dead calm day and it streams just as hard. */
    apparent(vel, out) { return out.copy(this.v).sub(vel); },
  });
})();
