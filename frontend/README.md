# RehabLoop frontend (owner: Steve)

Vite + React + TypeScript. See `../docs/frontend_guide.md` before changing
anything; it lists what is implemented, what is waiting on the backend, and the
remaining gaps.

```bash
npm ci
npm run dev        # http://localhost:5173
npm test           # Vitest unit and component tests
npm run lint && npm run typecheck && npm run build
npm run format:check
```

`node_modules` is shared between branches. Run `npm ci` again after switching
to a branch with a different `package.json` (for example one that still uses
`echarts`).

Public config only: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`,
`VITE_API_BASE_URL`, `VITE_FRAME_SAMPLE_RATE`. The service-role key must never
appear here.

## Try a camera session locally

1. Start the Compose stack and open `http://localhost:5173` (camera permission
   is available on localhost; remote browsers need HTTPS).
2. Sign in with a Supabase patient account that has an active assigned protocol.
   The development-only synthetic sign-in button is currently not rendered (see
   section 4.1 of the frontend guide), so local `AUTH_MODE=dev` testing has no
   UI entry point. **Explore without an account** opens display-only demo
   screens with simulated data; it cannot start a real session.
3. From patient home, choose **Start with protocol review**, then camera setup:
   accept the camera-processing notice, enable the preview, confirm the framing
   checklist, then start the session.
4. Allow camera permission in the browser. Pause stops the camera; Resume asks
   for camera access again. **End session** asks for confirmation, then closes
   the stream and opens the result route.

The fixture vision mode is for plumbing tests only. A simulated event is
labelled in the live screen and is not real movement measurement. The stream API
returns numeric estimates and quality events, but no pose landmarks, so the live
screen does not draw a skeleton. Camera frames are sent transiently for
processing; raw video is not stored.

The Recovery Twin's 3D model (`public/models/twin-rig.glb`) is not in Git; the
view falls back to a 2D schematic until it is added.
