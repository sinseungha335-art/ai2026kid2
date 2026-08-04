# Implementation Plan: 전국 어린이 보호구역 안심 보행 지도 및 경로 추천 서비스

본 계획서는 `전국어린이보호구역표준데이터.csv` 데이터를 바탕으로 어린이 보호구역 지도 시각화, 20m 접근 사운드/시각 알림, 사이드바 조건 필터링, 마커 클릭 상세 팝업, 출발지/도착지 길찾기, 그리고 **CCTV 밀집도와 넓은 도로폭 중심의 스쿨존 안심 최적 보행 경로 추천 시스템**을 구현하기 위한 기술적 가이드라인입니다.

---

## 1. 주요 개발 단계 (Phase Overview)

```mermaid
flowchart TD
    A[Step 1: CSV 데이터 파싱 및 정제] --> B[Step 2: 웹 서비스 기본 골격 및 지도 UI 구축]
    B --> C[Step 3: 마커 클러스터링 & 상세 팝업 구현]
    C --> D[Step 4: 사이드바 필터링 모듈 구축]
    D --> E[Step 5: 20m 거리 연산 & 경고 알림 엔진]
    E --> F[Step 6: 길찾기 & CCTV/도로폭 가중 스쿨존 안심 경로 추천]
    F --> G[Step 7: 웹 서버 실행 & 통합 검증]
```

---

## 2. 모듈별 상세 구현 내용 (Component Specifications)

### 2.1 데이터 변환 및 정제 (`convert_data.js`)
- **목적**: `전국어린이보호구역표준데이터.csv` (EUC-KR 인코딩, ~14,648행)를 브라우저에서 고성능으로 로딩할 수 있는 JSON 및 JS 구조체로 변환.
- **파싱 로직**:
  - `시설종류`, `대상시설명`, `소재지도로명주소`, `소재지지번주소`
  - `위도` (Latitude), `경도` (Longitude) -> 유효성 좌표 검증 (위도 33~39, 경도 124~132)
  - `보호구역도로폭` -> 숫자(Float) 파싱 (예: "6~12m" -> 평균값 9m 또는 최소값 파싱)
  - `관할경찰서명`
  - `CCTV설치여부` (Y/N), `CCTV설치대수` -> 숫자(Int) 파싱
- **출력 경로**: `data/schoolzones.js` (`const SCHOOL_ZONES = [...]` 전역 객체 생성)

---

### 2.2 웹 화면 및 레이아웃 (`index.html`, `styles.css`)
- **디자인 컨셉**: Dark Modern Theme (다크 모드 + Emerald Green Accent)
- **주요 UI 컴포넌트**:
  1. **좌측 필터 & 경로 탐색 사이드바** (Width: 380px, Collapsible)
     - 탭 1: `보호구역 필터 & 검색` (지역선택, 시설종류, 도로폭 슬라이더, CCTV 필터)
     - 탭 2: `안심 보행 길찾기` (출발지/도착지 입력, 안심 경로 추천 버튼, 경로 요약)
     - 탭 3: `실시간 접근 알림 설정` (알림 ON/OFF, 20m 범위 표시, 위치 시뮬레이터)
  2. **메인 지도 영역**
     - OpenStreetMap + Leaflet.js Base Map
     - Leaflet.markercluster 적용 (14,000+ 마커 고성능 렌더링)
     - 사용자 위치 핀 & 20m 접근 위험/경고 서클(Circle Overlay)
     - 보행 경로 Polyline (일반 경로: 파란색 점선, 스쿨존 안심 경로: 초록색 실선)
     - 출발지/도착지 텍스트 입력창 **실시간 자동완성(Autocomplete Dropdown)** 및 **지오코딩 변환 엔진** 적용.
  3. **20m 접근 토스트 & 사운드 컨트롤**
     - 오른쪽 상단 접근 알림 메세지 패널
     - Web Audio API 기반 비프 경고음 재생 버튼

---

### 2.3 데이터 연동 & 마커 팝업 (`app.js` - Marker Module)
- **요구사항 만족**:
  - **마커 클릭 시 Popup 내용**:
    - `대상시설명` (예: 이천초등학교)
    - `소재지 주소` (도로명주소 우선 / 지번주소)
    - `보호구역도로폭` (예: 10m)
    - `관할경찰서명` (예: 이천경찰서)
    - 추가 표시: CCTV 설치대수 (예: 3대)
- **시설종류별 마커 컬러 아이콘**:
  - 초등학교: Yellow / Gold
  - 유치원: Emerald / Green
  - 어린이집: Cyan / Blue
  - 특수학교/기타: Purple / Pink

---

### 2.4 사이드바 필터링 모듈 (`app.js` - Filter Module)
- **실시간 반응형 필터**:
  - **지역 선택**: 시/도 Select, 시/군/구 Select
  - **시설종류**: 전체, 초등학교, 유치원, 어린이집 다중 체크박스
  - **보호구역 도로폭 범위**: Dual Range Slider (예: 0m ~ 30m)
  - **CCTV 필터**: 설치 여부 (전체 / Y만) 및 최소 설치 대수 (0대 ~ 10대 이상)
- 필터 조건 변경 시 Leaflet MarkerGroup이 0.1초 내 즉시 재구성.

---

### 2.5 20m 접근 거리 계산 및 알림 모듈 (`app.js` - Geofence Module)
- **거리 계산 공식 (Haversine Formula)**:
  $$d = 2r \arcsin\left(\sqrt{\sin^2\left(\frac{\Delta \phi}{2}\right) + \cos(\phi_1)\cos(\phi_2)\sin^2\left(\frac{\Delta \lambda}{2}\right)}\right)$$
- **알림Trigger 조건**:
  - 사용자 현재 위치 ↔ 가장 가까운 어린이 보호구역 중심 좌표 간 거리가 $\le 20\text{m}$ 일 때
  - Web Audio API (Frequency 880Hz Beep Sound) 울림.
  - 화면 상단에 "⚠️ 어린이 보호구역 20m 이내 접근 중! (OO초등학교)" 경고 토스트 팝업.
- **위치 이동 시뮬레이터**:
  - 지도를 클릭하거나 경로 이동 버튼을 눌러 위치를 이동시키며 20m 접근 알림을 손쉽게 테스팅 가능.

---

### 2.6 스쿨존 중심 최적 안심 보행 경로 추천 (`app.js` - Routing Module)
- **핵심 요구사항**: 일반 최단 경로 대신 **CCTV 밀집도가 높고 도로폭이 넓은 스쿨존 중심의 보행 경로** 추천.
- **경로 알고리즘 & 가중치 수식**:
  - 출발지($S$) ↔ 도착지($T$) 간 주변 도로 네트워크 노드 및 스쿨존 웨이포인트 수집.
  - 가중치(Cost) 연산:
    $$\text{Cost} = \text{Distance} \times \left( 1.0 - \left( 0.4 \times \frac{\text{CCTV 대수}}{MaxCCTV} + 0.3 \times \frac{\text{도로폭}}{MaxWidth} + 0.3 \times \text{IsSchoolZone} \right) \right)$$
  - CCTV 대수가 많고 도로폭이 넓은 스쿨존 구간을 지나갈 때 Cost가 크게 감소하므로, 경로 알고리즘이 해당 안전 구간으로 유도됨.
- **경로 표시 및 비교**:
  - `일반 경로 (Standard Route)`: 순수 최단 보행 경로 (파란색 라인)
  - `스쿨존 안심 추천 경로 (Safe Zone Route)`: CCTV 및 넓은 도로폭 중심 안심 경로 (초록색 굵은 라인 + 안심 점수 표시)
  - 경로 상세 카드: 총 거리, 예상 도보 시간, 통과 스쿨존 개수, 평균 CCTV 밀집도 및 안심 지수 (★5개 만점)

---

## 3. 파일 구성 및 변경 계획

| 구분 | 파일 경로 | 설명 |
| :--- | :--- | :--- |
| **NEW** | [prd.md](file:///c:/Users/CSE037/Desktop/ai2026kid2/prd.md) | 제품 요구사항 정의서 (완료) |
| **NEW** | [implementation_plan.md](file:///c:/Users/CSE037/Desktop/ai2026kid2/implementation_plan.md) | 프로젝트 구현 계획서 |
| **NEW** | [convert_data.js](file:///c:/Users/CSE037/Desktop/ai2026kid2/convert_data.js) | CSV -> JS/JSON 데이터 변환 스크립트 |
| **NEW** | [data/schoolzones.js](file:///c:/Users/CSE037/Desktop/ai2026kid2/data/schoolzones.js) | 변환된 정제 데이터 파이프라인 |
| **NEW** | [index.html](file:///c:/Users/CSE037/Desktop/ai2026kid2/index.html) | 웹 애플리케이션 메인 HTML |
| **NEW** | [styles.css](file:///c:/Users/CSE037/Desktop/ai2026kid2/styles.css) | UI 테마 및 반응형 CSS 스타일 |
| **NEW** | [app.js](file:///c:/Users/CSE037/Desktop/ai2026kid2/app.js) | 지도, 마커, 팝업, 알림, 필터, 길찾기 구현 |
| **NEW** | [serve.ps1](file:///c:/Users/CSE037/Desktop/ai2026kid2/serve.ps1) | 로컬 HTTP 개발 서버 실행 스크립트 |

---

## 4. 검증 및 테스트 계획 (Verification Plan)

1. **데이터 파싱 검증**: Node.js로 `convert_data.js`를 실행하여 `data/schoolzones.js`에 약 14,000건 이상의 정상 좌표 데이터가 파싱되었는지 확인.
2. **지도 & 클러스터 검증**: 웹 브라우저 접속 시 전국 지도 상 마커 클러스터가 렌더링되는지 확인.
3. **마커 팝업 검증**: 마커 클릭 시 **대상시설명, 주소, 보호구역도로폭, 관할경찰서명** 4대 필수 필드가 팝업에 출력되는지 확인.
4. **20m 알림 테스트**: 위치 시뮬레이터 핀을 20m 거리 내로 이동 시 경고음(Beep)과 경고 팝업이 출력되는지 확인.
5. **사이드바 필터 테스트**: 도로폭 범위 슬라이더 및 CCTV 필터 적용 시 마커가 올바르게 차단/표시되는지 확인.
6. **스쿨존 안심 경로 추천 테스트**: 출발지/도착지 설정 시 **일반 경로 vs CCTV/도로폭 중심 스쿨존 안심 추천 경로** 2개가 지도에 다색 라인으로 표시되고 안심 점수가 계산되는지 최종 검증.
