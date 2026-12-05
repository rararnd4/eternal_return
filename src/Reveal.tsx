import { useEffect, useRef, type CSSProperties } from "react";
import type { Item, Named } from "./data/types";
import { machineInfo, weaponLabel, type MachineId } from "./machines";
import type { Draw } from "./roulette";
import "./cinematic.css";

type Clue = { label: string; text: string };
type Card = { label: string; glyph: string; value: Named; item?: Item };
export type Cinematic = { id: MachineId; cards: Card[]; clues: Clue[] };
export type Reveal = { cinematic: Cinematic; frame: number };
const traitGroups: Record<string, string> = { Havoc: "파괴", Fortification: "저항", Support: "지원", Chaos: "혼돈" };

export function makeCinematic(id: MachineId, result: Draw, locks: boolean[]): Cinematic | null {
  const info = machineInfo[id];
  const weapon = result.weaponType ? weaponLabel(result.weaponType, result.character) : "";
  const card = (value: Named, i: number): Card => ({ value, label: info.labels[i], glyph: info.glyphs[i] });
  if (id === "character" && result.character) {
    const profile = result.weaponType ? result.character.weaponProfiles?.[result.weaponType] : undefined;
    return { id, cards: [card(result.character, 0)], clues: [
      { label: "무기군", text: weapon },
      { label: "전투 거리", text: profile?.range ?? "" },
      { label: "전투 유형", text: profile?.combatStyle ?? "" },
    ].filter(clue => clue.text) };
  }
  if (id === "traits") {
    const cards = result.traits.flatMap((value, i) => value ? [card(value, i)] : []);
    return { id, cards, clues: [
      { label: "주 계열", text: traitGroups[result.traits[0]?.group ?? ""] ?? result.traits[0]?.group ?? "" },
      { label: "부 계열", text: traitGroups[result.traits[3]?.group ?? ""] ?? result.traits[3]?.group ?? "" },
    ].filter(clue => clue.text) };
  }
  if (id !== "early" && id !== "late") return null;
  const cards = result[id].flatMap((item, i) =>
    item?.grade === "Legend" && !locks[i] ? [{ ...card(item, i), item }] : [],
  );
  if (!cards.length) return null;
  const materials = [...new Set(cards.flatMap(({ item }) => item?.rareMaterials ?? []))];
  const abilities = [...new Set(cards.flatMap(({ item }) => item?.specialAbility ? [item.specialAbility] : []))];
  return { id, cards, clues: [
    { label: "장비 등급", text: "전설" },
    { label: "주요 제작 재료", text: materials.join(" · ") },
    { label: "확인된 특수 능력", text: abilities.join(" · ") },
  ].filter(clue => clue.text) };
}

export function RevealDialog({ reveal, onSkip, onContinue }: { reveal: Reveal; onSkip: () => void; onContinue: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => element.close();
  }, []);

  const { cinematic: { id, cards, clues }, frame } = reveal;
  const info = machineInfo[id];
  const result = frame > clues.length;
  const activeClue = clues[frame - 1];
  const gear = id === "early" || id === "late";
  const title = gear ? "전설 장비 공개" : `${info.title} 공개`;
  const style = {
    "--film-accent": gear ? "#ffd074" : info.color,
    "--card-count": cards.length,
  } as CSSProperties;

  return <dialog ref={dialog} className={`film film-${id}`} style={style} aria-labelledby="film-title"
    data-machine={id} data-chapter={result ? "result" : activeClue ? "clue" : "opening"}
    onCancel={event => { event.preventDefault(); onSkip(); }}>
    <div className="film-scene" aria-hidden="true">
      <div className="film-horizon" /><div className="film-light" />
      <div className="film-gate"><i /><i /><i /></div>
      <div className="film-doors"><i /><i /></div>
    </div>
    <header className="film-header">
      <h2 id="film-title">{title}</h2>
        <button type="button" autoFocus onClick={result ? onContinue : onSkip}>{result ? "계속" : "연출 건너뛰기"} <span aria-hidden="true">››</span></button>
    </header>
    <div className="film-content" role="status" aria-live="polite">
      {result ? (
        <div className="film-results" key="result">
          {id === "character" ? <div className="film-subject">
            <div className="film-emblem" aria-hidden="true">{cards[0]?.glyph}</div>
            <h3>{cards[0]?.value.name}</h3>
            <p>{clues.map(clue => clue.text).join(" · ")}</p>
          </div> : <ul className="film-cards">
            {cards.map(({ label, glyph, value, item }, i) => <li key={value.code} style={{ "--entry": `${i * 120}ms` } as CSSProperties}>
              <span className="film-card-icon" aria-hidden="true">{glyph}</span>
              <span className="film-card-label">{label}</span>
              <h3>{value.name}</h3>
              {item && <dl className="film-item-info">
                <div><dt>제작 재료</dt><dd>{item.recipe?.join(" + ") || "제작식 없음"}</dd></div>
                <div><dt>고유 능력치</dt><dd>{item.uniqueStats?.join(" · ") || "없음"}</dd></div>
                <div><dt>특수 능력</dt><dd>{item.specialAbility ?? "확인 정보 없음"}</dd></div>
              </dl>}
            </li>)}
          </ul>}
        </div>
      ) : (
        <div className="film-beat" key={frame}>
          <span className="film-emblem" aria-hidden="true">{info.glyphs[0]}</span>
          <p>{activeClue?.label ?? "루미아 연구소"}</p>
          <strong>{activeClue?.text ?? "격납고 개방"}</strong>
        </div>
      )}
    </div>
    <div className="film-timeline" aria-hidden="true">
      {Array.from({ length: clues.length + 2 }, (_, i) => <i key={i} data-complete={i <= frame} />)}
    </div>
  </dialog>;
}
