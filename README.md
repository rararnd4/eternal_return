# Eternal Return Slot Roulette

이터널 리턴 실험체, 특성, 장비를 뽑는 React + TypeScript + Vite 룰렛입니다.
2D로 시작하며, 상단의 **3D** 버튼으로 React Three Fiber 머신을 사용할 수 있습니다.

## 실행

Node.js 22.12 이상이 필요합니다.

```bash
npm install
npm run dev
```

터미널에 표시된 주소(기본 `http://localhost:5173`)를 브라우저에서 여세요.
전체 뽑기는 실험체 → 특성 → 초반템 → 후반템 순으로 진행됩니다. 각 머신의 레버는 클릭하거나 아래로 드래그할 수 있습니다.
실험체·특성과 전설 장비는 전체 화면 컷신에서 단서가 하나씩 공개됩니다. **계속**은 현재 공개 화면을 닫고, **연출 건너뛰기** 또는 Esc는 진행 중인 뽑기의 남은 연출을 건너뜁니다.
초반템은 영웅(보라) 장비, 후반템은 전설(노랑) 장비로 구성됩니다.
앞의 보조 두 칸은 핵심 특성과 같은 계열에서, 뒤의 보조 두 칸은 다른 한 계열에서 뽑습니다. 두 쌍 모두 첫 칸은 `Sub1`, 둘째 칸은 `Sub2`입니다.
실험체를 뽑으면 그 실험체가 사용할 수 있는 무기군 하나도 정해집니다. 장비의 무기 칸은 선택된 무기군에서만 뽑습니다. 실험체를 잠그면 무기군도 유지됩니다.
두 장비 룰렛의 결과와 잠금은 각각 유지됩니다. 공유 URL은 초반과 후반 장비를 함께 복원합니다. 다른 기기에서 공유 URL을 열려면 두 기기에서 같은 호스팅 주소에 접근할 수 있어야 합니다.

## 단계별 구조와 명령

| 단계 | 주요 파일 | 명령 |
| --- | --- | --- |
| 1. API 탐색 | `scripts/fetch-data.ts` | `npm run data:inspect`, `npm run data:schema` |
| 2. 데이터 가공 | `scripts/normalize-data.ts`, `src/data/types.ts`, `src/data/catalog.json` | `npm run data:fetch` |
| 3. 뽑기 로직과 테스트 | `src/roulette.ts`, `src/config.ts`, `tests/roulette.test.ts` | `npm test` |
| 4. 2D 화면 | `src/App.tsx`, `src/styles.css`, `src/sound.ts` | `npm run dev` |
| 5. 3D 슬롯머신 | `src/Scene.tsx`, `public/models/` | `npm run dev` 후 상단 **3D** 선택 |

`src/config.ts`의 `modeGrades`에서 초반과 후반 등급을 조정할 수 있습니다.
효과음을 추가할 때는 `src/sound.ts`의 `sources`에 레버, 회전, 정지, 결과 파일 경로를 지정하세요.

## 데이터 갱신과 빌드

`npm run build`는 공식 API에서 데이터를 갱신한 뒤 `dist/`를 생성합니다.
갱신에는 프로젝트 루트의 `.env`에 있는 `ER_API_KEY`가 필요합니다.
포함된 JSON을 사용해 빌드하려면 `npm run build:offline`을 실행하세요.
빌드 결과는 `npm run preview`에서 확인할 수 있습니다.

브라우저는 `src/data/catalog.json`만 읽습니다. `.env`는 Git에서 제외됩니다.
현재 카탈로그는 기본 모드 장비와 활성화된 핵심·보조 특성을 사용합니다.
전설 장비 컷신은 공식 API 제작식과 고유 능력치를 표시합니다. 명명된 특수 효과는 공식 패치 노트에서 장비와의 연결을 확인한 경우에 표시합니다. 확인되지 않은 항목은 `확인 정보 없음`으로 표시합니다.

## Tripo 모델

`public/models/`에 `body-1.glb`, `body-5.glb`, `lever.glb`, `button.glb`, `sign.glb`를 추가하면 해당 부품을 불러옵니다. 파일이 없는 부품은 기본 도형으로 표시됩니다. 룰렛 릴은 Cylinder와 캔버스 텍스처로 렌더링합니다.
