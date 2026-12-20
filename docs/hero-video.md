# Homepage hero video

**Selected clip:** "Stock Market Trading Data Display in Dark Room" by Rafael Minguet Delgado on Pexels.
Page: https://www.pexels.com/video/stock-market-trading-data-display-in-dark-room-38736271/ (video id 38736271, 3840x2160, 50 fps, 30 s, licence "Free").
Source file used by the script: `https://videos.pexels.com/video-files/38736271/16457057_2560_1440_50fps.mp4` (the 2560x1440 rendition; no need to download 4K).

**Licence:** the Pexels licence (https://www.pexels.com/license/) allows free use, including commercial use, without attribution; attribution to the creator is appreciated but not required, and is recorded here. The clip may not be sold unmodified or used to imply endorsement.

**Status:** the build environment could not reach `videos.pexels.com`, so the clip has NOT been downloaded, previewed or processed there. The page works without it (a still, dark chart-style backdrop is used). To add it, from a machine with internet access:

```bash
scripts/prepare-hero-video.sh        # downloads, then writes apps/web/public/media/hero-1080.mp4 and hero-poster.jpg
```

Before publishing, **watch the clip once** and check it against the brief: no readable logos, faces or watermarks, and good space for the headline on the left. If it is unsuitable, pick another Pexels clip and pass the downloaded file: `scripts/prepare-hero-video.sh path/to/other.mp4` (then update this file with its credit).

**How the page uses it** (`HeroMedia` component): the video is muted, looping, inline and has no audio track. It is skipped (the still backdrop is shown instead) when the visitor prefers reduced motion or has Save-Data on, when the file is missing, and when the browser refuses autoplay. A dark overlay keeps the text readable.
