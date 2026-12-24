# Yash Patel — Engineering Portfolio

Personal portfolio of Yash Patel, a Computer Science student at Florida International University focused on AI engineering and software development.

**Portfolio:** [yashpatel.me](https://www.yashpatel.me/) · **LinkedIn:** [Yash Patel](https://linkedin.com/in/yashpatel2006)

## Featured work

| Project | Focus |
| --- | --- |
| [Zuuke](https://zuuke.shop) | AI PC builder with compatibility checks |
| [QuarryCode](https://github.com/Spartan2516/quarrycode) | Repository-aware RAG with cited answers |
| [SrcFold](https://github.com/Spartan2516/SrcFold) | Local CLI that fits relevant code into a token budget |
| [Heliovyn](https://github.com/Spartan2516/heliovyn) | Sunlight simulator and furniture placement planner |
| [OrderRift](https://github.com/Spartan2516/OrderRift) | Order-dependence testing for AI agent workflows |
| [SeatLatch](https://github.com/Spartan2516/SeatLatch) | Course enrollment API without double booking |
| [Temvian](https://github.com/Spartan2516/Temvian) | Finds machine learning features that used future information |
| [Tivorla](https://github.com/Spartan2516/tivorla) | Step-by-step guides made from a photo of a device |
| [AI Resume Analyzer](https://github.com/Spartan2516/ai-resume-analyzer) | Resume and job description similarity |
| [Girgres website](https://github.com/Spartan2516/girgres-website) | Product catalog and inquiry site |

## Implementation

Plain HTML, CSS, and JavaScript modules. No framework, build step, or runtime dependencies.

The page is complete semantic HTML first. When WebGL2 is available and the visitor hasn't asked for reduced motion, a single canvas behind the page draws one point cloud that starts as the portrait and reshapes itself for each chapter as you scroll. Otherwise the same page shows the photographs and demo recordings without animation.

- **Edit content:** everything readable is in `index.html`. The animation code never repeats it.
- **Add a scene:** write a point builder in `js/shapes.js`, add its framing to `LOOK` in `js/main.js`, and put `data-scene="name"` on a section with a `data-stage` element inside. The stage's box sets where the shape appears.
- **Add a project:** copy an `<li>` in the `More projects` list, put its recording (`.mp4`) and poster (`.webp`), 1120 by 700, in `images/demos/`, and add a matching hub in `graph()` in `js/shapes.js`.
- **Motion preference:** the footer button overrides the system setting and is remembered.

## Run locally

```bash
python -m http.server 8000
```

Open http://localhost:8000. The production domain is configured in canonical metadata; legacy deployment domains redirect to the primary site.

## Repository layout

- `index.html`: page structure, content, and metadata
- `css/site.css`: styling for the live and static versions
- `js/main.js`: navigation and the scroll controller
- `js/scene.js`: WebGL2 renderer and shaders
- `js/shapes.js`: point targets for each scene, including portrait sampling
- `images/portfolio/`: photographs and the link-preview card
- `images/demos/`: a recording and poster image for each project
- `fonts/`: self-hosted Manrope and IBM Plex Mono (SIL Open Font License)
- `uploads/`: resume and earlier media
- `favicons/`, `robots.txt`, `sitemap.xml`, `404.html`: icons, search discovery, and redirects
