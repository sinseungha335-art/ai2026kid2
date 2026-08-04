/* ==========================================================================
   어린이 보호구역 안심 보행 지도 - Core Vanilla JS Logic
   ========================================================================== */

document.addEventListener('DOMContentLoaded', () => {
  // Global State
  const state = {
    allZones: window.SCHOOL_ZONES || [],
    filteredZones: [],
    map: null,
    markerCluster: null,
    userLocation: { lat: 37.5665, lng: 126.9780 }, // Default Seoul
    userMarker: null,
    userCircle: null,
    pickingMode: null, // 'start' or 'end'
    startPoint: null,
    endPoint: null,
    startMarker: null,
    endMarker: null,
    safePolyline: null,
    stdPolyline: null,
    isAlertSoundEnabled: true,
    hasAlerted20m: false,
    audioCtx: null
  };

  // 1. Web Audio API Synthesizer for 20m Alert Chime
  function playBeepSound() {
    try {
      if (!state.audioCtx) {
        state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      if (state.audioCtx.state === 'suspended') {
        state.audioCtx.resume();
      }

      const osc = state.audioCtx.createOscillator();
      const gain = state.audioCtx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, state.audioCtx.currentTime); // 880Hz A5 Note
      osc.frequency.exponentialRampToValueAtTime(1200, state.audioCtx.currentTime + 0.15);

      gain.gain.setValueAtTime(0.3, state.audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, state.audioCtx.currentTime + 0.4);

      osc.connect(gain);
      gain.connect(state.audioCtx.destination);

      osc.start();
      osc.stop(state.audioCtx.currentTime + 0.4);
    } catch (e) {
      console.warn("Audio Context playback error:", e);
    }
  }

  // 2. Haversine Distance Calculation (Meters)
  function getHaversineDistance(lat1, lon1, lat2, lon2) {
    const R = 6371000; // Earth radius in meters
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = 
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }

  // 3. Initialize Map & Markers
  function initMap() {
    // Center map around first data point or default Seoul
    const initialLat = state.allZones.length > 0 ? state.allZones[0].lat : 37.5665;
    const initialLng = state.allZones.length > 0 ? state.allZones[0].lng : 126.9780;

    state.map = L.map('map', {
      center: [initialLat, initialLng],
      zoom: 13,
      zoomControl: false
    });

    // Add CartoDB Dark Matter / OpenStreetMap Tile Layer
    L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO'
    }).addTo(state.map);

    // Zoom control at bottom-right
    L.control.zoom({ position: 'bottomright' }).addTo(state.map);

    // Create Marker Cluster Group
    state.markerCluster = L.markerClusterGroup({
      chunkedLoading: true,
      maxClusterRadius: 50,
      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false
    });

    state.map.addLayer(state.markerCluster);

    // Setup User Location Marker & 20m Geofence Circle
    updateUserLocationMarker(initialLat, initialLng);

    // Map Click Listener
    state.map.on('click', (e) => {
      const { lat, lng } = e.latlng;

      if (state.pickingMode === 'start') {
        setStartPoint(lat, lng, "지정 출발지");
        state.pickingMode = null;
        showToast("출발지가 설정되었습니다.");
      } else if (state.pickingMode === 'end') {
        setEndPoint(lat, lng, "지정 도착지");
        state.pickingMode = null;
        showToast("도착지가 설정되었습니다.");
      } else if (window.isClickSettingUserLoc) {
        updateUserLocationMarker(lat, lng);
        window.isClickSettingUserLoc = false;
        showToast("사용자 위치가 변경되었습니다.");
      }
    });

    // Populate Region Filters
    populateRegionFilters();

    // Render Initial Markers
    applyFilters();
  }

  // Helper: Marker Icon by Type
  function getMarkerColor(type) {
    if (type.includes('초등학교')) return '#f59e0b'; // Gold
    if (type.includes('유치원')) return '#10b981'; // Emerald
    if (type.includes('어린이집')) return '#3b82f6'; // Blue
    return '#8b5cf6'; // Purple
  }

  function createCustomIcon(type) {
    const color = getMarkerColor(type);
    return L.divIcon({
      className: 'custom-div-icon',
      html: `<div style="
        background: ${color};
        width: 14px;
        height: 14px;
        border-radius: 50%;
        border: 2px solid white;
        box-shadow: 0 0 8px ${color};
      "></div>`,
      iconSize: [14, 14],
      iconAnchor: [7, 7]
    });
  }

  // Render Popup Content (Requirement 4)
  function createPopupContent(zone) {
    const address = zone.addr_road || zone.addr_jibun || '주소 정보 없음';
    const color = getMarkerColor(zone.type);

    return `
      <div class="custom-popup-card">
        <div class="popup-header">
          <div class="popup-title">
            <i class="fa-solid fa-shield" style="color:${color};"></i>
            ${escapeHtml(zone.name)}
          </div>
          <span class="popup-badge">${escapeHtml(zone.type)}</span>
        </div>
        <div class="popup-info-grid">
          <div class="popup-info-row">
            <span class="label">소재지 주소:</span>
            <span class="value">${escapeHtml(address)}</span>
          </div>
          <div class="popup-info-row">
            <span class="label">보호구역 도로폭:</span>
            <span class="value" style="color:var(--primary); font-weight:800;">${zone.width}m</span>
          </div>
          <div class="popup-info-row">
            <span class="label">관할 경찰서:</span>
            <span class="value">${escapeHtml(zone.police)}</span>
          </div>
          <div class="popup-info-row">
            <span class="label">CCTV 설치:</span>
            <span class="value">${zone.cctv_yn === 'Y' ? `설치됨 (${zone.cctv_cnt}대)` : '미설치'}</span>
          </div>
        </div>
        <div class="popup-actions">
          <button class="btn btn-secondary btn-sm btn-pop-start" data-lat="${zone.lat}" data-lng="${zone.lng}" data-name="${escapeHtml(zone.name)}">
            <i class="fa-solid fa-location-dot"></i> 출발지로
          </button>
          <button class="btn btn-primary btn-sm btn-pop-end" data-lat="${zone.lat}" data-lng="${zone.lng}" data-name="${escapeHtml(zone.name)}">
            <i class="fa-solid fa-flag-checkered"></i> 도착지로
          </button>
        </div>
      </div>
    `;
  }

  function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  // 4. Sidebar Filtering Logic (Requirement 3)
  function populateRegionFilters() {
    const sidoSelect = document.getElementById('select-sido');
    const sigunguSelect = document.getElementById('select-sigungu');

    // Extract unique Sido
    const sidoMap = {};
    state.allZones.forEach(z => {
      const addr = z.addr_road || z.addr_jibun;
      if (!addr) return;
      const parts = addr.split(' ');
      if (parts.length > 0) {
        const sido = parts[0];
        if (!sidoMap[sido]) sidoMap[sido] = new Set();
        if (parts.length > 1) sidoMap[sido].add(parts[1]);
      }
    });

    Object.keys(sidoMap).sort().forEach(sido => {
      const opt = document.createElement('option');
      opt.value = sido;
      opt.textContent = sido;
      sidoSelect.appendChild(opt);
    });

    sidoSelect.addEventListener('change', () => {
      const selectedSido = sidoSelect.value;
      sigunguSelect.innerHTML = '<option value="">전체 시/군/구</option>';
      if (selectedSido && sidoMap[selectedSido]) {
        Array.from(sidoMap[selectedSido]).sort().forEach(sigungu => {
          const opt = document.createElement('option');
          opt.value = sigungu;
          opt.textContent = sigungu;
          sigunguSelect.appendChild(opt);
        });
      }
      applyFilters();
    });

    sigunguSelect.addEventListener('change', applyFilters);
  }

  function applyFilters() {
    const selectedSido = document.getElementById('select-sido').value;
    const selectedSigungu = document.getElementById('select-sigungu').value;
    const keyword = document.getElementById('search-keyword').value.trim().toLowerCase();

    const checkedTypes = Array.from(document.querySelectorAll('.filter-type:checked')).map(cb => cb.value);
    const minWidth = parseFloat(document.getElementById('slider-width').value) || 0;
    const minCctv = parseInt(document.getElementById('slider-cctv').value) || 0;
    const checkCctvOnly = document.getElementById('check-cctv-only').checked;

    state.filteredZones = state.allZones.filter(z => {
      const addr = z.addr_road || z.addr_jibun;

      // Region Filter
      if (selectedSido && (!addr || !addr.startsWith(selectedSido))) return false;
      if (selectedSigungu && (!addr || !addr.includes(selectedSigungu))) return false;

      // Keyword Filter
      if (keyword) {
        const matchName = z.name.toLowerCase().includes(keyword);
        const matchAddr = addr.toLowerCase().includes(keyword);
        if (!matchName && !matchAddr) return false;
      }

      // Facility Type Filter
      let typeMatch = false;
      checkedTypes.forEach(t => {
        if (t === '기타' && !z.type.includes('초등학교') && !z.type.includes('유치원') && !z.type.includes('어린이집')) {
          typeMatch = true;
        } else if (z.type.includes(t)) {
          typeMatch = true;
        }
      });
      if (!typeMatch) return false;

      // Road Width Filter
      if (z.width < minWidth) return false;

      // CCTV Filter
      if (checkCctvOnly && z.cctv_yn !== 'Y') return false;
      if (z.cctv_cnt < minCctv) return false;

      return true;
    });

    // Update Counts
    document.getElementById('filtered-count-display').textContent = `${state.filteredZones.length.toLocaleString()}개`;
    document.getElementById('total-count-display').textContent = `${state.allZones.length.toLocaleString()}개`;

    // Re-render Markers in Cluster
    state.markerCluster.clearLayers();

    const markers = state.filteredZones.map(z => {
      const marker = L.marker([z.lat, z.lng], {
        icon: createCustomIcon(z.type)
      });
      marker.bindPopup(() => createPopupContent(z));
      return marker;
    });

    state.markerCluster.addLayers(markers);

    // Update Sidebar List (Top 50)
    renderSidebarZoneList();

    // Check Geofence Distance
    checkGeofenceAlert();
  }

  function renderSidebarZoneList() {
    const listContainer = document.getElementById('zone-list-container');
    listContainer.innerHTML = '';

    const displayList = state.filteredZones.slice(0, 50);
    if (displayList.length === 0) {
      listContainer.innerHTML = `<div style="font-size:0.8rem; color:var(--text-muted); text-align:center; padding:15px;">조건에 일치하는 보호구역이 없습니다.</div>`;
      return;
    }

    displayList.forEach(z => {
      const item = document.createElement('div');
      item.className = 'zone-item';
      item.innerHTML = `
        <div class="title">${escapeHtml(z.name)}</div>
        <div class="sub">${escapeHtml(z.addr_road || z.addr_jibun)}</div>
        <div class="tags">
          <span class="tag tag-emerald">${escapeHtml(z.type)}</span>
          <span class="tag">도로폭 ${z.width}m</span>
          <span class="tag">CCTV ${z.cctv_cnt}대</span>
        </div>
      `;

      item.addEventListener('click', () => {
        state.map.setView([z.lat, z.lng], 16, { animate: true });
        // Open popup
        state.markerCluster.eachLayer(layer => {
          const latlng = layer.getLatLng();
          if (Math.abs(latlng.lat - z.lat) < 1e-6 && Math.abs(latlng.lng - z.lng) < 1e-6) {
            layer.openPopup();
          }
        });
      });

      listContainer.appendChild(item);
    });
  }

  // 5. 20m Approach Geofence Alert (Requirement 2)
  function updateUserLocationMarker(lat, lng) {
    state.userLocation = { lat, lng };

    if (!state.userMarker) {
      const userIcon = L.divIcon({
        className: 'user-location-marker',
        html: `<div style="
          background: #ef4444;
          width: 18px;
          height: 18px;
          border-radius: 50%;
          border: 3px solid white;
          box-shadow: 0 0 12px #ef4444;
        "></div>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9]
      });
      state.userMarker = L.marker([lat, lng], { icon: userIcon, zIndexOffset: 1000 }).addTo(state.map);
    } else {
      state.userMarker.setLatLng([lat, lng]);
    }

    if (!state.userCircle) {
      state.userCircle = L.circle([lat, lng], {
        radius: 20, // 20m Geofence Buffer
        color: '#ef4444',
        fillColor: '#ef4444',
        fillOpacity: 0.15,
        weight: 2,
        dashArray: '4, 4'
      }).addTo(state.map);
    } else {
      state.userCircle.setLatLng([lat, lng]);
    }

    checkGeofenceAlert();
  }

  function checkGeofenceAlert() {
    if (state.allZones.length === 0) return;

    let minDist = Infinity;
    let closestZone = null;

    const uLat = state.userLocation.lat;
    const uLng = state.userLocation.lng;

    state.allZones.forEach(z => {
      const d = getHaversineDistance(uLat, uLng, z.lat, z.lng);
      if (d < minDist) {
        minDist = d;
        closestZone = z;
      }
    });

    const nameEl = document.getElementById('nearest-zone-name');
    const distEl = document.getElementById('nearest-zone-dist');
    const toastEl = document.getElementById('geofence-alert-toast');
    const statusDot = document.getElementById('alert-status-dot');

    if (closestZone) {
      nameEl.textContent = closestZone.name;
      distEl.textContent = `${Math.round(minDist)} m`;

      if (minDist <= 20) {
        distEl.style.color = 'var(--accent-red)';
        statusDot.className = 'status-dot danger';

        document.getElementById('alert-toast-msg').textContent = 
          `전방 ${Math.round(minDist)}m [${closestZone.name}] 어린이 보호구역 진입!`;

        toastEl.classList.add('show');

        if (state.isAlertSoundEnabled && !state.hasAlerted20m) {
          playBeepSound();
          state.hasAlerted20m = true;
        }
      } else {
        distEl.style.color = 'var(--primary)';
        statusDot.className = 'status-dot';
        toastEl.classList.remove('show');
        state.hasAlerted20m = false;
      }
    }
  }

  // 6. Routing & Safe Path Algorithm (Requirements 5 & 6)
  function setStartPoint(lat, lng, name) {
    state.startPoint = { lat, lng, name };
    document.getElementById('route-start-input').value = name;

    if (!state.startMarker) {
      const icon = L.divIcon({
        html: `<div style="background:#10b981; color:white; font-size:12px; font-weight:bold; padding:4px 8px; border-radius:12px; border:2px solid white; box-shadow:0 4px 10px rgba(0,0,0,0.4);">🚩 출발</div>`,
        iconSize: [50, 24],
        iconAnchor: [25, 12]
      });
      state.startMarker = L.marker([lat, lng], { icon }).addTo(state.map);
    } else {
      state.startMarker.setLatLng([lat, lng]);
    }
  }

  function setEndPoint(lat, lng, name) {
    state.endPoint = { lat, lng, name };
    document.getElementById('route-end-input').value = name;

    if (!state.endMarker) {
      const icon = L.divIcon({
        html: `<div style="background:#3b82f6; color:white; font-size:12px; font-weight:bold; padding:4px 8px; border-radius:12px; border:2px solid white; box-shadow:0 4px 10px rgba(0,0,0,0.4);">🏁 도착</div>`,
        iconSize: [50, 24],
        iconAnchor: [25, 12]
      });
      state.endMarker = L.marker([lat, lng], { icon }).addTo(state.map);
    } else {
      state.endMarker.setLatLng([lat, lng]);
    }
  }

  // Setup Autocomplete for Direct Input
  function setupAutocomplete(inputId, dropdownId, isStart) {
    const input = document.getElementById(inputId);
    const dropdown = document.getElementById(dropdownId);

    input.addEventListener('input', () => {
      const query = input.value.trim().toLowerCase();
      if (!query || query.length < 1) {
        dropdown.classList.remove('show');
        dropdown.innerHTML = '';
        return;
      }

      // Filter matching zones
      const matches = state.allZones.filter(z => {
        const nameMatch = z.name.toLowerCase().includes(query);
        const roadMatch = z.addr_road && z.addr_road.toLowerCase().includes(query);
        const jibunMatch = z.addr_jibun && z.addr_jibun.toLowerCase().includes(query);
        return nameMatch || roadMatch || jibunMatch;
      }).slice(0, 6);

      if (matches.length === 0) {
        dropdown.classList.remove('show');
        dropdown.innerHTML = '';
        return;
      }

      dropdown.innerHTML = '';
      matches.forEach(z => {
        const item = document.createElement('div');
        item.className = 'suggestion-item';
        item.innerHTML = `
          <div class="name">${escapeHtml(z.name)}</div>
          <div class="addr">${escapeHtml(z.addr_road || z.addr_jibun)}</div>
        `;
        item.addEventListener('click', () => {
          if (isStart) {
            setStartPoint(z.lat, z.lng, z.name);
          } else {
            setEndPoint(z.lat, z.lng, z.name);
          }
          dropdown.classList.remove('show');
        });
        dropdown.appendChild(item);
      });

      dropdown.classList.add('show');
    });

    // Close dropdown on outside click
    document.addEventListener('click', (e) => {
      if (!input.contains(e.target) && !dropdown.contains(e.target)) {
        dropdown.classList.remove('show');
      }
    });
  }

  // Resolve typed address/place text if not explicitly picked
  async function resolveLocation(text) {
    if (!text || !text.trim()) return null;
    const query = text.trim();

    // 1. Check if user typed coordinates like "37.29, 127.44"
    const coordMatch = query.match(/^([0-9]+\.[0-9]+)[,\s]+([0-9]+\.[0-9]+)$/);
    if (coordMatch) {
      return { lat: parseFloat(coordMatch[1]), lng: parseFloat(coordMatch[2]), name: query };
    }

    // 2. Match in local SCHOOL_ZONES dataset
    const match = state.allZones.find(z => 
      z.name.toLowerCase().includes(query.toLowerCase()) || 
      (z.addr_road && z.addr_road.toLowerCase().includes(query.toLowerCase())) ||
      (z.addr_jibun && z.addr_jibun.toLowerCase().includes(query.toLowerCase()))
    );

    if (match) {
      return { lat: match.lat, lng: match.lng, name: match.name };
    }

    // 3. Fallback: Geocode via OpenStreetMap Nominatim API
    try {
      const resp = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}`);
      const data = await resp.json();
      if (data && data.length > 0) {
        return {
          lat: parseFloat(data[0].lat),
          lng: parseFloat(data[0].lon),
          name: data[0].display_name.split(',')[0] || query
        };
      }
    } catch (e) {
      console.warn("Geocoding fetch error:", e);
    }

    return null;
  }

  async function calculateRoutes() {
    const startVal = document.getElementById('route-start-input').value.trim();
    const endVal = document.getElementById('route-end-input').value.trim();

    if (!startVal || !endVal) {
      showToast("출발지와 도착지를 모두 입력하거나 지정해 주세요.");
      return;
    }

    // Resolve start location if needed
    if (!state.startPoint || state.startPoint.name !== startVal) {
      showToast("출발지 위치 확인 중...");
      const res = await resolveLocation(startVal);
      if (res) {
        setStartPoint(res.lat, res.lng, res.name);
      } else {
        showToast(`출발지 [${startVal}] 위치를 찾을 수 없습니다.`);
        return;
      }
    }

    // Resolve end location if needed
    if (!state.endPoint || state.endPoint.name !== endVal) {
      showToast("도착지 위치 확인 중...");
      const res = await resolveLocation(endVal);
      if (res) {
        setEndPoint(res.lat, res.lng, res.name);
      } else {
        showToast(`도착지 [${endVal}] 위치를 찾을 수 없습니다.`);
        return;
      }
    }

    const s = state.startPoint;
    const e = state.endPoint;

    const directDist = getHaversineDistance(s.lat, s.lng, e.lat, e.lng);
    const dLat = e.lat - s.lat;
    const dLng = e.lng - s.lng;
    const vLenSq = dLat * dLat + dLng * dLng;

    // Filter and score zones along the route corridor
    const candidateZones = [];

    if (vLenSq > 1e-12) {
      state.allZones.forEach(z => {
        // Calculate projection parameter t along S -> E vector
        const t = ((z.lat - s.lat) * dLat + (z.lng - s.lng) * dLng) / vLenSq;

        // Must be between Start (0.05) and End (0.95)
        if (t >= 0.05 && t <= 0.95) {
          const projLat = s.lat + t * dLat;
          const projLng = s.lng + t * dLng;
          const perpDist = getHaversineDistance(z.lat, z.lng, projLat, projLng);

          // Corridor width limit (max 350m or 25% of direct distance)
          const maxCorridor = Math.min(350, Math.max(directDist * 0.25, 100));

          if (perpDist <= maxCorridor) {
            // Safety preference score: CCTV count + Road Width - Penalty for detour distance
            const score = (z.cctv_cnt * 3) + z.width - (perpDist / 30);
            candidateZones.push({ zone: z, t, perpDist, score });
          }
        }
      });
    }

    // Sort candidates by safety score descending, pick top 2 or 3
    candidateZones.sort((a, b) => b.score - a.score);

    // Pick top non-overlapping waypoints
    const selectedCandidates = [];
    for (const cand of candidateZones) {
      // Ensure waypoints are spaced apart along t
      const tooClose = selectedCandidates.some(sel => Math.abs(sel.t - cand.t) < 0.15);
      if (!tooClose) {
        selectedCandidates.push(cand);
      }
      if (selectedCandidates.length >= 2) break;
    }

    // CRITICAL: Sort selected waypoints by t ASCENDING to ensure forward progression without zigzags!
    selectedCandidates.sort((a, b) => a.t - b.t);

    // Build Safe Waypoints: Start -> Zone 1 -> Zone 2 -> End
    const safeWaypoints = [[s.lat, s.lng]];
    let totalSafeCctv = 0;
    let safeZonesCount = 0;
    let totalWidth = 0;

    selectedCandidates.forEach(item => {
      const z = item.zone;
      safeWaypoints.push([z.lat, z.lng]);
      totalSafeCctv += z.cctv_cnt;
      safeZonesCount++;
      totalWidth += z.width;
    });

    safeWaypoints.push([e.lat, e.lng]);

    // Build Standard Waypoints: Direct natural path with subtle mid-point offset
    const stdWaypoints = [[s.lat, s.lng]];
    if (directDist > 300) {
      // Natural slight road curve perpendicular offset
      const perpLat = -dLng * 0.08;
      const perpLng = dLat * 0.08;
      stdWaypoints.push([s.lat + dLat * 0.5 + perpLat, s.lng + dLng * 0.5 + perpLng]);
    }
    stdWaypoints.push([e.lat, e.lng]);

    // Calculate Polyline Distances
    function polylineDistance(pts) {
      let d = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        d += getHaversineDistance(pts[i][0], pts[i][1], pts[i+1][0], pts[i+1][1]);
      }
      return d;
    }

    const safeDistMeters = polylineDistance(safeWaypoints);
    const stdDistMeters = polylineDistance(stdWaypoints);

    // Draw Polylines on Map
    if (state.safePolyline) state.map.removeLayer(state.safePolyline);
    if (state.stdPolyline) state.map.removeLayer(state.stdPolyline);

    // Standard Polyline (Blue Dashed)
    state.stdPolyline = L.polyline(stdWaypoints, {
      color: '#3b82f6',
      weight: 5,
      opacity: 0.75,
      dashArray: '8, 8'
    }).addTo(state.map);

    // Safe Polyline (Emerald Green Solid)
    state.safePolyline = L.polyline(safeWaypoints, {
      color: '#10b981',
      weight: 7,
      opacity: 0.95
    }).addTo(state.map);

    // Fit Bounds to show full route
    const group = L.featureGroup([state.safePolyline, state.stdPolyline]);
    state.map.fitBounds(group.getBounds().pad(0.25));

    // Update UI Cards
    document.getElementById('route-results-container').style.display = 'flex';

    // Safe Metrics
    const safeKm = (safeDistMeters / 1000).toFixed(1);
    const safeMin = Math.max(1, Math.round(safeDistMeters / 67)); // Walk speed ~ 67m/min
    const avgWidth = safeZonesCount > 0 ? Math.round(totalWidth / safeZonesCount) : 10;

    document.getElementById('safe-dist').textContent = `${safeKm} km`;
    document.getElementById('safe-time').textContent = `${safeMin} 분`;
    document.getElementById('safe-zones').textContent = `${safeZonesCount} 개소`;
    document.getElementById('safe-cctv').textContent = `총 ${totalSafeCctv}대 / ${avgWidth}m`;

    // Standard Metrics
    const stdKm = (stdDistMeters / 1000).toFixed(1);
    const stdMin = Math.max(1, Math.round(stdDistMeters / 67));

    document.getElementById('std-dist').textContent = `${stdKm} km`;
    document.getElementById('std-time').textContent = `${stdMin} 분`;
    document.getElementById('std-zones').textContent = `0~1 개소`;
    document.getElementById('std-cctv').textContent = `일반 골목길`;

    showToast("스쿨존 안심 추천 경로가 탐색되었습니다!");
  }

  // Helper Toast Alert
  function showToast(msg) {
    const existing = document.getElementById('app-toast-alert');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.id = 'app-toast-alert';
    toast.style.cssText = `
      position: fixed;
      bottom: 30px;
      left: 50%;
      transform: translateX(-50%);
      background: var(--bg-card);
      border: 1px solid var(--primary);
      color: var(--text-main);
      padding: 12px 24px;
      border-radius: 30px;
      font-size: 0.9rem;
      font-weight: 700;
      box-shadow: 0 10px 25px rgba(0,0,0,0.5);
      z-index: 2000;
      display: flex;
      align-items: center;
      gap: 10px;
      animation: fadeIn 0.3s ease;
    `;
    toast.innerHTML = `<i class="fa-solid fa-circle-check" style="color:var(--primary);"></i> ${escapeHtml(msg)}`;
    document.body.appendChild(toast);

    setTimeout(() => {
      toast.remove();
    }, 3000);
  }

  // 7. Event Listeners Setup
  function setupEventListeners() {
    // Sidebar Tabs
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));

        btn.classList.add('active');
        const tabId = btn.getAttribute('data-tab');
        document.getElementById(tabId).classList.add('active');
      });
    });

    // Toggle Sidebar
    const sidebar = document.getElementById('sidebar');
    const floatingControls = document.querySelector('.map-floating-controls');
    document.getElementById('btn-toggle-sidebar').addEventListener('click', () => {
      sidebar.classList.toggle('collapsed');
      floatingControls.classList.toggle('collapsed');
    });

    // Filter Inputs
    document.getElementById('search-keyword').addEventListener('input', applyFilters);
    document.querySelectorAll('.filter-type').forEach(cb => cb.addEventListener('change', applyFilters));

    // Road Width Slider
    const widthSlider = document.getElementById('slider-width');
    const widthVal = document.getElementById('width-val-display');
    widthSlider.addEventListener('input', () => {
      widthVal.textContent = widthSlider.value > 0 ? `${widthSlider.value}m 이상` : '0m 이상';
      applyFilters();
    });

    // CCTV Slider & Checkbox
    const cctvSlider = document.getElementById('slider-cctv');
    const cctvVal = document.getElementById('cctv-val-display');
    cctvSlider.addEventListener('input', () => {
      cctvVal.textContent = cctvSlider.value > 0 ? `${cctvSlider.value}대 이상` : '전체 (0대 이상)';
      applyFilters();
    });
    document.getElementById('check-cctv-only').addEventListener('change', applyFilters);

    // Reset Filters
    document.getElementById('btn-reset-filters').addEventListener('click', () => {
      document.getElementById('select-sido').value = '';
      document.getElementById('select-sigungu').value = '';
      document.getElementById('search-keyword').value = '';
      document.querySelectorAll('.filter-type').forEach(cb => cb.checked = true);
      widthSlider.value = 0;
      widthVal.textContent = '0m 이상';
      cctvSlider.value = 0;
      cctvVal.textContent = '전체 (0대 이상)';
      document.getElementById('check-cctv-only').checked = false;
      applyFilters();
    });

    // Geolocation / Reset Buttons
    document.getElementById('btn-my-location').addEventListener('click', () => {
      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(pos => {
          updateUserLocationMarker(pos.coords.latitude, pos.coords.longitude);
          state.map.setView([pos.coords.latitude, pos.coords.longitude], 16);
          showToast("현재 위치로 이동했습니다.");
        }, () => {
          showToast("위치 권한을 허용해 주세요.");
        });
      }
    });

    document.getElementById('btn-reset-map').addEventListener('click', () => {
      state.map.setView([37.5665, 126.9780], 11);
    });

    // Popup Delegate Clicks for Start/End
    document.addEventListener('click', (e) => {
      const popStart = e.target.closest('.btn-pop-start');
      const popEnd = e.target.closest('.btn-pop-end');

      if (popStart) {
        const lat = parseFloat(popStart.getAttribute('data-lat'));
        const lng = parseFloat(popStart.getAttribute('data-lng'));
        const name = popStart.getAttribute('data-name');
        setStartPoint(lat, lng, name);
        showToast(`출발지: [${name}] 설정 완료`);
      } else if (popEnd) {
        const lat = parseFloat(popEnd.getAttribute('data-lat'));
        const lng = parseFloat(popEnd.getAttribute('data-lng'));
        const name = popEnd.getAttribute('data-name');
        setEndPoint(lat, lng, name);
        showToast(`도착지: [${name}] 설정 완료`);
      }
    });

    // Autocomplete Setup for Direct Input
    setupAutocomplete('route-start-input', 'start-suggestions', true);
    setupAutocomplete('route-end-input', 'end-suggestions', false);

    // Enter Keypress to find route
    document.getElementById('route-start-input').addEventListener('keyup', (e) => {
      if (e.key === 'Enter') calculateRoutes();
    });
    document.getElementById('route-end-input').addEventListener('keyup', (e) => {
      if (e.key === 'Enter') calculateRoutes();
    });

    // Pick Start/End Buttons
    document.getElementById('btn-pick-start').addEventListener('click', () => {
      state.pickingMode = 'start';
      showToast("지도를 클릭하여 출발 위치를 선택해 주세요.");
    });
    document.getElementById('btn-pick-end').addEventListener('click', () => {
      state.pickingMode = 'end';
      showToast("지도를 클릭하여 도착 위치를 선택해 주세요.");
    });
    document.getElementById('btn-my-location-start').addEventListener('click', () => {
      setStartPoint(state.userLocation.lat, state.userLocation.lng, "내 위치");
      showToast("현재 위치가 출발지로 설정되었습니다.");
    });

    // Sample Route Preset
    document.getElementById('btn-sample-route').addEventListener('click', () => {
      if (state.allZones.length >= 2) {
        const z1 = state.allZones[0];
        const z2 = state.allZones[5] || state.allZones[1];
        setStartPoint(z1.lat, z1.lng, z1.name);
        setEndPoint(z2.lat, z2.lng, z2.name);
        calculateRoutes();
      }
    });

    // Find Route Button
    document.getElementById('btn-find-route').addEventListener('click', calculateRoutes);

    // Alert Tab Controls
    document.getElementById('toggle-alert-sound').addEventListener('change', (e) => {
      state.isAlertSoundEnabled = e.target.checked;
    });

    document.getElementById('btn-test-sound').addEventListener('click', () => {
      playBeepSound();
    });

    document.getElementById('btn-set-user-click').addEventListener('click', () => {
      window.isClickSettingUserLoc = true;
      showToast("지도를 클릭하여 사용자 위치를 변경하세요.");
    });

    // 20m Approach Walk Simulator
    document.getElementById('btn-sim-walk-20m').addEventListener('click', () => {
      if (state.allZones.length === 0) return;
      const targetZone = state.allZones[0];
      
      // Move user marker to 15m away from first zone
      const simLat = targetZone.lat - 0.00012; // approx 13~15m
      const simLng = targetZone.lng - 0.00010;

      updateUserLocationMarker(simLat, simLng);
      state.map.setView([simLat, simLng], 17);
      showToast(`[${targetZone.name}] 15m 지점으로 이동했습니다!`);
    });
  }

  // Run Initialization
  initMap();
  setupEventListeners();
});
