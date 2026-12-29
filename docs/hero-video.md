# Homepage hero video

**Current clip:** supplied by the owner (`VID-20261228-WA0001.mp4`): hands using a phone in front of trading screens. It replaces the Pexels clip considered earlier.

**Licence:** not recorded. The owner should confirm the right to use it commercially and note the source here.

**Processing:** 15-second seamless loop, 1920x1080, 25 fps, no audio, darkened and slightly desaturated. Output: `apps/web/public/media/hero-1080.mp4` and `hero-poster.jpg`. The page adds its own dark overlay.

Do not run `scripts/prepare-hero-video.sh` without a file argument: with no argument it downloads the old Pexels clip and overwrites these files.

The `HeroMedia` component shows a still backdrop instead when the visitor prefers reduced motion or has Save-Data on, or if the video cannot play.
