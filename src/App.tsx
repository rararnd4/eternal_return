import { Component, lazy, Suspense, useRef, useState, type CSSProperties, type ReactNode } from "react";
import source from "./data/catalog.json";
import { gradeStyle, itemModes, modeGrades } from "./config";
import type { Catalog, Item, Named } from "./data/types";
import { cryptoIndex, decodeDraw, drawCharacter, drawItems, drawTraits, encodeDraw, type Draw, type Locks } from "./roulette";
import { machineInfo, reelColor, weaponLabel, type MachineId, type Phase } from "./machines";
import { makeCinematic, RevealDialog, type Reveal } from "./Reveal";
import { useSound } from "./sound";

const catalog: Catalog = source as Catalog;
const Scene = lazy(() => import("./Scene"));
const machineOrder: MachineId[] = ["character", "traits", ...itemModes];
const initialLocks: Locks = { character: false, traits: Array(5).fill(false), early: Array(5).fill(false), late: Array(5).fill(false) };

function supports3D() {
  try {
    const context = document.createElement("canvas").getContext("webgl2");
    if (!context) return false;
    context.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch { return false; }
}

class SceneBoundary extends Component<{ children: ReactNode; fail: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.fail(); }
  render() { return this.state.failed ? null : this.props.children; }
}

function Lever({ title, pulling, disabled, onPull }: { title: string; pulling: boolean; disabled: boolean; onPull: () => void }) {
  const start = useRef<number | null>(null);
  const dragged = useRef(false);
  const [offset, setOffset] = useState(0);
  return (
    <button className="lever" type="button" aria-label={`${title} 레버 당기기`} title="클릭하거나 아래로 드래그"
      disabled={disabled} data-pulling={pulling}
      style={{ "--pull": `${offset}px` } as CSSProperties}
      onPointerDown={event => {
        if (event.button !== 0) return;
        dragged.current = false;
        start.current = event.clientY;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        if (start.current !== null) setOffset(Math.max(0, Math.min(26, event.clientY - start.current)));
      }}
      onPointerUp={event => {
        if (start.current !== null && event.clientY - start.current >= 14) {
          dragged.current = true;
          onPull();
        }
        start.current = null;
        setOffset(0);
      }}
      onPointerCancel={() => { start.current = null; setOffset(0); }}
      onClick={event => {
        if (event.detail === 0 || !dragged.current) onPull();
        dragged.current = false;
      }}>
      <span className="lever-track"><span className="lever-knob" /></span>
      <span>당기기</span>
    </button>
  );
}

function Machine({ id, values, locks, busy, phase, view, onPull, onLock, fail3D, children }: {
  id: MachineId; values: (Named | null)[]; locks: boolean[]; busy: boolean; phase: Phase | null;
  view: boolean; onPull: () => void; onLock: (index: number) => void; fail3D: () => void; children?: ReactNode;
}) {
  const info = machineInfo[id];
  const local = phase?.machine === id ? phase : null;
  return (
    <section className={`machine machine-${id}`} style={{ "--accent": info.color } as CSSProperties} aria-labelledby={`title-${id}`}>
      <header className="machine-heading">
        <div className="machine-title">
          <span className="module-mark" aria-hidden="true">{info.glyphs[0]}</span>
          <h2 id={`title-${id}`}>{info.title}</h2>
        </div>
        {children}
      </header>
      <div className={`machine-board ${view ? "has-scene" : ""}`}>
        <div className="machine-content">
          {view && <SceneBoundary fail={fail3D}><Suspense fallback={<div className="scene-loading">3D 불러오는 중</div>}>
            <Scene id={id} values={values} phase={local} onFailure={fail3D} />
          </Suspense></SceneBoundary>}
          <div className="reels" style={{ "--count": values.length } as CSSProperties}>
            {values.map((value, i) => {
              const spinning = local?.spinning[i];
              const grade = value && "grade" in value ? gradeStyle[(value as Item).grade].label : null;
              return (
                <div className="reel-column" key={info.labels[i]} style={{ "--reel-color": reelColor(value, info.color) } as CSSProperties}>
                  <div className="reel-label">{info.labels[i]}</div>
                  <div className={`reel ${spinning ? "spinning" : ""} ${local?.settling[i] ? "settling" : ""} ${value ? "filled" : ""} ${locks[i] ? "locked" : ""}`}>
                    <span className="glyph" aria-hidden="true">{info.glyphs[i]}</span>
                    <span className="reel-name" title={value?.name}>{value?.name ?? "—"}</span>
                    {grade && <span className="reel-grade">{grade}</span>}
                  </div>
                  <button type="button" className="lock" disabled={busy || !value} aria-pressed={!!locks[i]}
                    aria-label={`${info.title} ${info.labels[i]} ${locks[i] ? "잠금 해제" : "잠금"}`} onClick={() => onLock(i)}>
                    <span className="lock-icon" aria-hidden="true" />{locks[i] ? "LOCKED" : "LOCK"}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
        <Lever title={info.title} pulling={!!local?.lever} disabled={busy} onPull={onPull} />
      </div>
    </section>
  );
}

export function App() {
  const [draw, setDraw] = useState(() => decodeDraw(window.location.search, catalog));
  const [locks, setLocks] = useState(initialLocks);
  const [view, setView] = useState(false);
  const [phase, setPhase] = useState<Phase | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [manual, setManual] = useState<{ label: string; text: string } | null>(null);
  const running = useRef(false);
  const skip = useRef(false);
  const pendingPauses = useRef(new Set<() => void>());
  const finishResultFrame = useRef<(() => void) | null>(null);
  const sound = useSound();

  const rows = (id: MachineId, data: Draw) => id === "character" ? [data.character] : data[id];
  const lockRow = (id: MachineId) => id === "character" ? [locks.character] : locks[id];

  function nextDraw(id: MachineId, current: Draw): Draw {
    if (id === "character") return drawCharacter(catalog, current, locks, cryptoIndex);
    if (id === "traits") return { ...current, traits: drawTraits(catalog.traits, current.traits, locks.traits, cryptoIndex) };
    return { ...current, [id]: drawItems(catalog.items, current.character, current.weaponType, id, current[id], locks[id], cryptoIndex) };
  }

  function skipReveal() {
    skip.current = true;
    setReveal(null);
    for (const finish of pendingPauses.current) finish();
  }

  async function roll(ids: MachineId[]) {
    if (running.current) return;
    let next = draw;
    const sequence: { id: MachineId; result: Draw }[] = [];
    try {
      for (const id of ids) {
        next = nextDraw(id, next);
        sequence.push({ id, result: next });
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "뽑기에 실패했습니다.");
      return;
    }
    running.current = true;
    setBusy(true);
    setManual(null);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    skip.current = reduced;
    const pause = (ms: number, resultFrame = false) => skip.current ? Promise.resolve() : new Promise<void>(resolve => {
      const done = () => {
        window.clearTimeout(timer);
        pendingPauses.current.delete(done);
        if (resultFrame) finishResultFrame.current = null;
        resolve();
      };
      const timer = window.setTimeout(done, ms);
      pendingPauses.current.add(done);
      if (resultFrame) finishResultFrame.current = done;
    });
    try {
      for (const { id, result } of sequence) {
        const spinning = lockRow(id).map(locked => !locked);
        if (!spinning.some(Boolean)) continue;
        const settling = spinning.map(() => false);
        const show = (lever = false) => setPhase({ machine: id, lever, spinning: [...spinning], settling: [...settling] });
        setStatus(`${machineInfo[id].title} 뽑는 중…`);
        setPhase({ machine: id, lever: true, spinning: spinning.map(() => false), settling });
        sound("lever");
        const cinematic = skip.current ? null : makeCinematic(id, result, lockRow(id));
        const playback = (async () => {
          if (!cinematic) return;
          for (let frame = 0; frame <= cinematic.clues.length + 1 && !skip.current; frame++) {
            setReveal({ cinematic, frame });
            const finalFrame = frame > cinematic.clues.length;
            await pause(finalFrame ? (id === "early" || id === "late" ? 7500 : 2900) : frame === 0 ? 1150 : 1550, finalFrame);
          }
        })();
        await pause(300);
        show(true);
        sound("spin");
        await pause(650);
        for (let i = 0; i < spinning.length; i++) {
          if (!spinning[i]) continue;
          settling[i] = true;
          show();
          await pause(225);
          spinning[i] = false;
          settling[i] = false;
          show();
          setDraw(current => {
            if (id === "character") return result;
            if (id === "traits") {
              const traits: Draw["traits"] = [...current.traits];
              traits[i] = result.traits[i];
              return { ...current, traits };
            }
            const items: Draw[typeof id] = [...current[id]];
            items[i] = result[id][i];
            return { ...current, [id]: items };
          });
          sound("stop");
        }
        sound("result");
        await playback;
        setReveal(null);
      }
      setDraw(next);
      setStatus(sequence.some(({ id }) => lockRow(id).some(locked => !locked)) ? "뽑기 완료" : "선택한 칸이 모두 잠겨 있습니다.");
    } finally {
      running.current = false;
      setReveal(null);
      setPhase(null);
      setBusy(false);
    }
  }

  function toggleLock(id: MachineId, i: number) {
    if (running.current || !rows(id, draw)[i]) return;
    setLocks(current => id === "character" ? { ...current, character: !current.character } :
      { ...current, [id]: current[id].map((locked, j) => i === j ? !locked : locked) });
  }

  function fail3D() {
    setView(false);
    setStatus("3D를 사용할 수 없어 2D로 전환했습니다.");
  }

  const weapon = draw.weaponType ? weaponLabel(draw.weaponType, draw.character) : null;
  const results = machineOrder.map(id => ({
    id,
    names: rows(id, draw).flatMap(value => value ? [id === "character" && weapon ? `${value.name} (${weapon})` : value.name] : []),
  }));
  const hasResult = results.some(({ names }) => names.length);
  async function copy(share: boolean) {
    const url = new URL(window.location.href);
    url.search = encodeDraw(draw);
    const label = share ? "공유 URL" : "결과 텍스트";
    const text = share ? url.toString() : [
      "이터널 리턴 · 루미아 룰렛",
      ...results.filter(({ names }) => names.length).map(({ id, names }) => `${machineInfo[id].title}: ${names.join(" / ")}`),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setManual(null);
      setStatus(`${label} 복사 완료`);
    } catch {
      setManual({ label, text });
      setStatus("아래 내용을 선택해 복사하세요.");
    }
  }

  return (
    <>
      <header className="topbar"><div className="wrap topbar-inner">
        <a className="brand" href="./" aria-label="루미아 룰렛 홈"><span className="brand-icon" aria-hidden="true">✳</span><span>LUMIA<span className="brand-muted"> / </span>ROULETTE</span></a>
        <div className="switch" role="group" aria-label="화면 모드">
          <button type="button" aria-pressed={!view} onClick={() => setView(false)}>2D</button>
          <button type="button" aria-pressed={view} onClick={() => { if (supports3D()) setView(true); else fail3D(); }}>3D</button>
        </div>
      </div></header>
      <main className="wrap">
        <section className="hero" aria-labelledby="page-title">
          <div className="hero-copy">
            <p className="eyebrow"><span /> ETERNAL RETURN</p>
            <h1 id="page-title">루미아 <em>룰렛</em></h1>
            <p className="subtitle">실험체, 특성, 장비를 무작위로 조합해 보세요.</p>
            <button className="primary" type="button" onClick={() => void roll(machineOrder)} disabled={busy}><span aria-hidden="true">⟳</span> 전체 뽑기</button>
          </div>
          <div className="hero-art" aria-hidden="true"><div className="radar-axis" /><div className="radar-ring r1" /><div className="radar-ring r2" /><div className="radar-ring r3" /><div className="radar-core"><span>✳</span></div><i className="radar-dot d1" /><i className="radar-dot d2" /><i className="radar-dot d3" /></div>
        </section>
        <div className="machine-grid">
          {machineOrder.map(id => <Machine key={id} id={id} values={rows(id, draw)} locks={lockRow(id)}
            phase={phase} busy={busy} view={view} fail3D={fail3D} onPull={() => void roll([id])} onLock={i => toggleLock(id, i)}>
            {id === "character" && weapon && <span className="weapon-tag">무기군 <strong>{weapon}</strong></span>}
            {(id === "early" || id === "late") && <span className="weapon-tag"><strong>{modeGrades[id].map(grade => gradeStyle[grade].label).join(" · ")}</strong> 등급</span>}
          </Machine>)}
        </div>
        <section className="summary" aria-labelledby="summary-title">
          <header>
            <h2 id="summary-title">결과 요약</h2>
            <div className="summary-actions">
              <button className="secondary" type="button" disabled={!hasResult || busy} onClick={() => void copy(false)}>결과 복사</button>
              <button className="secondary" type="button" disabled={!hasResult || busy} onClick={() => void copy(true)}>URL 공유</button>
            </div>
          </header>
          <div className="result-grid">
            {results.map(({ id, names }) => <div key={id} style={{ "--accent": machineInfo[id].color } as CSSProperties}>
              <h3>{machineInfo[id].title}</h3><p>{names.length ? names.join(" · ") : "—"}</p>
            </div>)}
          </div>
          {manual && <textarea aria-label={manual.label} readOnly value={manual.text} onFocus={event => event.currentTarget.select()} />}
        </section>
        <div className="status" role="status" aria-live="polite">{status}</div>
      </main>
      {reveal && <RevealDialog reveal={reveal} onSkip={skipReveal} onContinue={() => finishResultFrame.current?.()} />}
    </>
  );
}
