# Festify Venue Geolocation & Real-Time Tracking

This guide explains how Festify converts physical smartphone GPS coordinates into interactive positions on an SVG venue plan ($1000 \times 700$ units), why location testing often fails in local development, and how to test and calibrate the system seamlessly.

---

## 1. Teaching Note: Core Full-Stack Concepts Explained Simply

If you are new to full-stack geospatial development, these 5 concepts explain the entire system:

### 1. The HTML5 Geolocation API (`navigator.geolocation`)
Browsers expose a standard JavaScript API to read device coordinates:
* On **mobile phones**, it queries the onboard GNSS satellite chip (GPS, GLONASS, Galileo) supplemented by cellular towers and Wi-Fi beacons.
* On **laptops/desktops**, there is no hardware satellite chip. The browser performs a network lookup using your public IP and nearby Wi-Fi network IDs (BSSIDs). This produces a stationary, coarse position (often 50m to 1000m radius) that will not move if you walk around your desk.

### 2. Secure Contexts (`HTTPS` Restriction)
Because geolocation reveals a user's physical presence, W3C standards restrict the Geolocation API to **Secure Contexts**:
* Allowed: `https://...` or `http://localhost` / `http://127.0.0.1`.
* **Blocked:** Opening `http://192.168.x.x:5173` on your smartphone browser over local Wi-Fi causes `navigator.geolocation` to be disabled or immediately throw a `PERMISSION_DENIED` error without showing any prompt. Testing on a phone requires HTTPS or a secure tunnel.

### 3. Accuracy Radius
GPS readings are never single mathematical points. Every reading includes an `accuracy` metric in meters, representing a 95% confidence circle.
* Outdoors with clear sky view: $\approx 3 - 10\text{ m}$.
* Indoors or near concrete buildings: $\approx 20 - 80\text{ m}$.
* Festify visualizes this confidence radius as a translucent pulsing circle scaled to the SVG plan units. If accuracy is worse than 50 m, Festify displays a warning badge and ignores noisy jumps.

### 4. Projection & Affine Transformation (Spherical Earth $\to$ SVG Pixels)
* Earth is a sphere measured in degrees of Latitude and Longitude.
* Festify’s map is a 2D SVG canvas measuring $1000 \times 700$ coordinate units.
* **Equirectangular Projection:** Converts angular offsets $(\Delta\text{lat}, \Delta\text{lng})$ near the venue into local metric distances $(x_m, y_m)$ in meters:
  $$x_m = (\text{lng} - \text{lng}_0) \cdot \cos(\text{lat}_0 \cdot \frac{\pi}{180}) \cdot 111320$$
  $$y_m = (\text{lat} - \text{lat}_0) \cdot 110540$$
* **Affine Transformation:** Scales, rotates, and translates metric distances into SVG canvas coordinates $(x_{\text{plan}}, y_{\text{plan}})$:
  $$x_{\text{plan}} = a \cdot x_m + b \cdot y_m + 500$$
  $$y_{\text{plan}} = d \cdot x_m + e \cdot y_m + 350$$

### 5. CORS (Cross-Origin Resource Sharing)
When your frontend web page running on port `5173` or a tunnel (e.g. `*.ngrok-free.dev`) makes HTTP requests to an API server on port `3000`, the browser blocks the response unless the backend explicitly emits CORS headers (`Access-Control-Allow-Origin: *` and `Access-Control-Allow-Credentials: true`).

---

## 2. Life of One Location Update: Walkthrough

```
[Attendee Phone]
       │
       ▼ (1) User taps "📍 Locate Me"
[navigator.geolocation.watchPosition()]
       │
       ▼ (2) Hardware GPS Fix (lat, lng, accuracy)
[Client-side Projection: gpsToPlan() in geo.ts]
       │
       ▼ (3) Smooth Jitter via GpsPositionSmoother
[Instant 60fps SVG Render: Blue Dot at (x, y)]
       │
       ▼ (4) Throttled API Dispatch (max 1 call per 3s)
[POST /api/fests/:festId/venue/locate {lat, lng, accuracy}]
       │
       ▼ (5) Server checks VenueCalibration & ray-casts pointInPolygon()
[HTTP 200: {x, y, zone, nearestLandmark, nearestGate, distanceMeters, insideVenue}]
       │
       ▼ (6) UI updates active Zone, highlights nearest Gate & Landmark distance
```

1. **Attendee Action:** The attendee taps `"📍 Locate Me"` on the interactive venue map.
2. **Permission & Hardware Fix:** The browser requests location permission. The device GPS emits `(lat, lng, accuracy)`.
3. **Instant Local Projection:** Using the fest's cached `VenueCalibration`, `gpsToPlan()` instantly projects $(x, y)$ coordinates in milliseconds so the map feels silky-smooth (60 fps) without network latency.
4. **Moving Average Filter:** Readings pass through `GpsPositionSmoother` (4-sample moving average) which discards readings with accuracy $> 50\text{ m}$ and suppresses sudden teleport jumps.
5. **Throttled Server Sync:** The client calls `POST /api/fests/:festId/venue/locate` at most once every 3 seconds, sending the current JWT authentication header if logged in.
6. **Backend Verification & Containment:**
   * Server computes containment inside any polygon zone via the Jordan curve ray-casting algorithm (`pointInPolygon`).
   * Measures Euclidean distance in meters to all landmarks and entry gates.
   * Checks whether the user is inside the $1000 \times 700$ plan boundaries (`insideVenue`).
7. **Never an Invisible Dot:**
   * If `insideVenue === true`: The blue dot pulses at the user’s exact coordinates.
   * If `insideVenue === false`: The dot is **never** drawn off-screen. An edge indicator arrow appears on the map perimeter pointing toward the campus, accompanied by an alert banner: *"You're ~X km from the venue. Nearest entry gate: North Gate"*.

---

## 3. How to Test

### Method A: Laptop-Only Simulation (No GPS Hardware Needed)
You can test the entire workflow, zone detection, and gate alerts directly at your desk:

1. Start both servers:
   ```bash
   npm run dev
   ```
2. Open in your browser:
   ```
   http://localhost:5173/?debug=1
   ```
3. Click `"🎮 Simulate Location"`.
4. **Click-to-place:** Click anywhere on the map (e.g. Amphitheatre or Food Court). Notice:
   * The blue dot places at your cursor.
   * The Detail Panel updates with the active zone and nearest landmark distance.
   * The Debug HUD (`?debug=1`) shows live converted coordinates.
5. **Walk Demo:** Click `"🚶 Walk Demo"`.
   * Watch the animated dot smoothly enter through the North Gate, walk through the Open Air Amphitheatre, visit Food Court A and B, check the Auditorium, and exit via the South Gate.
   * Notice the zone names, landmarks, and edge alerts update live on every frame!
6. Click `"⏹ Stop Walk"` to pause the simulation.

---

### Method B: Testing on a Real Phone Over HTTPS

Because smartphone browsers block GPS on plain `http://<laptop-ip>:5173`, use one of these two methods:

#### Option 1: Cloudflare Tunnel (Zero Install / Recommended)
In two separate terminal windows on your laptop:

* **Tunnel Frontend (port 5173):**
  ```bash
  npx cloudflared tunnel --url http://localhost:5173
  ```
  Copy the generated URL (e.g. `https://random-words.trycloudflare.com`).

* **Tunnel Backend (port 3000):**
  ```bash
  npx cloudflared tunnel --url http://localhost:3000
  ```
  Copy the backend URL (e.g. `https://api-words.trycloudflare.com`).

* Open the frontend tunnel URL on your phone:
  ```
  https://random-words.trycloudflare.com/?debug=1
  ```
* If you set `VITE_API_URL` to the backend tunnel URL in `.env`, the phone talks directly to the backend over HTTPS!

#### Option 2: Local HTTPS with `mkcert`
1. Install mkcert on your laptop:
   ```bash
   choco install mkcert   # Windows
   mkcert -install
   mkcert localhost 127.0.0.1 <your-laptop-lan-ip>
   ```
2. In `vite.config.ts`, add the generated SSL certificate:
   ```ts
   import fs from 'fs';
   export default defineConfig({
     server: {
       https: {
         key: fs.readFileSync('./localhost-key.pem'),
         cert: fs.readFileSync('./localhost.pem'),
       },
       host: true,
     }
   });
   ```
3. Open `https://<your-laptop-ip>:5173` on your smartphone and tap `"📍 Locate Me"`.

---

### Method C: Admin Venue Calibration (Standing in the Fest Area)

To map the festival grounds so attendees' real GPS coordinates map accurately onto the SVG plan:

1. Log in as an **Admin** (`admin` / `password`).
2. Navigate to the **Venue Map** tab.
3. Click `"📐 Calibrate Map"`.
4. Choose **"📍 Set Venue Centre (Recommended - 1 Click)"**:
   * If you are physically standing at the campus/venue: tap `"📍 Use My Current Location"`. Your phone’s browser fills the exact Latitude and Longitude.
   * Or if testing in Patiala (Thapar University): tap `"🏫 Patiala Campus Preset"` (`30.3530, 76.3685`).
   * Enter the physical width (e.g. `300` m) and height (e.g. `210` m) of the venue grounds.
   * (Optional) Enter the campus orientation rotation in degrees if the plan is angled relative to North.
5. Tap `"💾 Save Venue Centre Calibration"`.
6. Done! The header immediately displays `✓ Calibrated` with the real coordinates, and any attendee opening the map within that area will see their live dot on screen.

---

## 4. Troubleshooting & Error States

| Error / State | Cause | How to Fix |
| :--- | :--- | :--- |
| **"Insecure Context"** | Accessed via `http://<ip>:5173` on a phone. | Use `localhost` on laptop, or run an HTTPS tunnel via Cloudflare/ngrok. |
| **"Permission Denied"** | Location permission was blocked earlier. | Tap the lock/tune icon in the browser URL bar $\to$ Permissions $\to$ Reset Location to "Allow" $\to$ Reload page. |
| **"Venue Not Calibrated"** | No calibration exists for this festival. | Log in as an Admin and click `"📐 Calibrate Map"` $\to$ `"Use My Current Location"` or campus preset. |
| **"Outside Venue" Banner** | User is physically standing outside the calibrated grounds. | Normal behavior! The edge arrow points towards the venue and highlights the nearest entry gate. |
| **"Low Accuracy" Warning** | Accuracy radius $> 50\text{ m}$ (coarse Wi-Fi fix). | Step outside into an open area with clear sky view for satellite GPS reception. |
