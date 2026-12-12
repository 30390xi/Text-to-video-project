/**
 * 分镜的规整与修改：
 * - 把大模型输出整理成稳定的结构（镜头编号、字段长度、时长配平）
 * - 把"导演意见"的修改方案套到分镜上，算出哪些镜头保留、哪些要重拍
 *
 * 时长规则：每个镜头 5–15 秒（两家模型都支持的区间），整片 15–30 秒（活动要求）。
 */
export const SHOT_LIMITS = Object.freeze({ minShot: 5, maxShot: 15 });
export const TOTAL_LIMITS = Object.freeze({ min: 15, max: 30 });
export const SHOT_SIZES = ['远景', '全景', '中景', '近景', '特写'];
const MAX_SHOTS = 6;

const EDITABLE_FIELDS = ['title', 'purpose', 'duration', 'shotSize', 'camera', 'action', 'event', 'characters', 'mood', 'sound', 'caption', 'transition'];
const FIELD_MAX = { title: 12, purpose: 8, camera: 40, action: 240, event: 30, mood: 80, sound: 80, caption: 30, transition: 24 };

export const arr = (v) => (Array.isArray(v) ? v : []);

export function text(value, max = 200) {
  if (value === undefined || value === null) return '';
  const s = String(value).replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function pickShotSize(value) {
  const s = text(value, 10);
  return SHOT_SIZES.find((size) => s.includes(size)) ?? (s.includes('大远') ? '远景' : s.includes('近') ? '近景' : '中景');
}

export function shotCountRange(total, limits = SHOT_LIMITS) {
  const min = Math.max(2, Math.ceil(total / limits.maxShot));
  const max = Math.max(min, Math.min(5, Math.floor(total / limits.minShot)));
  return { min, max };
}

export function clampTotal(total) {
  const n = Math.round(Number(total) || 20);
  return Math.min(TOTAL_LIMITS.max, Math.max(TOTAL_LIMITS.min, n));
}

/**
 * 按比例把时长配平成整数秒：总和等于 total，每段都在 [minShot, maxShot] 内，
 * 并且要得越多的镜头分到的时长不会比要得少的短（先带上下限按比例分配，再按最大余数取整）。
 */
export function rebalanceDurations(durations, total, { minShot, maxShot } = SHOT_LIMITS) {
  const n = durations.length;
  if (!n) return [];
  const target = Math.min(n * maxShot, Math.max(n * minShot, Math.round(total)));
  const raw = durations.map((d) => (Number.isFinite(Number(d)) && Number(d) > 0 ? Number(d) : target / n));

  // 1) 连续分配：超出上下限的镜头固定在边界，其余按比例分剩下的时长，直到没有越界
  const exact = new Array(n).fill(0);
  const fixed = new Array(n).fill(false);
  for (let round = 0; round <= n; round += 1) {
    const free = raw.map((_, i) => i).filter((i) => !fixed[i]);
    if (!free.length) break;
    const remaining = target - exact.reduce((sum, x, i) => (fixed[i] ? sum + x : sum), 0);
    const weight = free.reduce((sum, i) => sum + raw[i], 0);
    let changed = false;
    for (const i of free) {
      exact[i] = (raw[i] * remaining) / weight;
      if (exact[i] < minShot || exact[i] > maxShot) {
        exact[i] = Math.min(maxShot, Math.max(minShot, exact[i]));
        fixed[i] = true;
        changed = true;
      }
    }
    if (!changed) break;
  }

  // 2) 取整：先向下取整，差的秒数按小数部分从大到小补（同等时原本要得多的优先）
  const out = exact.map((x) => Math.min(maxShot, Math.max(minShot, Math.floor(x + 1e-9))));
  let rest = target - out.reduce((a, b) => a + b, 0);
  const order = exact
    .map((x, i) => ({ i, frac: x - Math.floor(x + 1e-9), weight: raw[i] }))
    .sort((a, b) => b.frac - a.frac || b.weight - a.weight);
  while (rest !== 0) {
    let progressed = false;
    // 补秒数时按小数部分从大到小；扣秒数时反过来，从小数部分最小的开始
    for (const { i } of rest > 0 ? order : [...order].reverse()) {
      if (rest === 0) break;
      if (rest > 0 && out[i] < maxShot) {
        out[i] += 1;
        rest -= 1;
        progressed = true;
      } else if (rest < 0 && out[i] > minShot) {
        out[i] -= 1;
        rest += 1;
        progressed = true;
      }
    }
    if (!progressed) break;
  }
  return out;
}

export function sumDurations(shots) {
  return shots.reduce((total, s) => total + (Number(s.duration) || 0), 0);
}

/** 把镜头里的人物称呼对齐到角色表（大模型有时写"小哥"、有时写"外卖小哥"）。 */
function resolveCast(names, actionText, characters) {
  const result = new Set();
  for (const raw of arr(names)) {
    const name = text(raw, 16);
    if (!name) continue;
    const hit = characters.find((c) => c.name === name) ?? characters.find((c) => c.name && (c.name.includes(name) || name.includes(c.name)));
    if (hit) result.add(hit.name);
  }
  for (const c of characters) if (actionText.includes(c.name)) result.add(c.name);
  return [...result];
}

function fitShotCount(shots, { min, max }) {
  let list = [...shots];
  if (list.length > max) {
    const keep = list.slice(0, max - 1);
    const rest = list.slice(max - 1);
    keep.push({
      ...rest[rest.length - 1],
      action: rest.map((s) => s.action).join('；'),
      duration: rest.reduce((t, s) => t + (Number(s.duration) || 0), 0),
    });
    list = keep;
  }
  while (list.length < min) {
    let longest = 0;
    list.forEach((s, i) => {
      if ((Number(s.duration) || 0) > (Number(list[longest].duration) || 0)) longest = i;
    });
    const s = list[longest];
    const half = (Number(s.duration) || 10) / 2;
    list.splice(longest, 1, { ...s, duration: half }, { ...s, title: `${s.title || '镜头'}（续）`, duration: half });
  }
  return list;
}

function normalizeShotFields(value) {
  // 大模型或前端可能给出 null / 字符串等异常条目，按空镜头处理（随后会被过滤掉）
  const s = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    title: text(s.title, FIELD_MAX.title),
    purpose: text(s.purpose, FIELD_MAX.purpose),
    duration: Number(s.duration),
    shotSize: pickShotSize(s.shotSize),
    camera: text(s.camera, FIELD_MAX.camera) || '固定机位',
    action: text(s.action ?? s.description, FIELD_MAX.action),
    event: text(s.event, FIELD_MAX.event),
    characters: arr(s.characters),
    mood: text(s.mood, FIELD_MAX.mood),
    sound: text(s.sound, FIELD_MAX.sound),
    caption: text(s.caption, FIELD_MAX.caption),
    transition: text(s.transition, FIELD_MAX.transition),
  };
}

function finalizeShots(rawShots, characters, total) {
  let shots = arr(rawShots)
    .map(normalizeShotFields)
    .filter((s) => s.action);
  if (!shots.length) throw new Error('分镜里没有可用的镜头');
  shots = fitShotCount(shots, shotCountRange(total));
  const durations = rebalanceDurations(
    shots.map((s) => s.duration),
    total,
  );
  return shots.map((s, i) => ({
    ...s,
    id: `s${i + 1}`,
    title: s.title || `镜头 ${i + 1}`,
    duration: durations[i],
    characters: resolveCast(s.characters, s.action, characters),
  }));
}

const asObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});

/** 「再来一条」的分镜：人物有固定外观，整体有统一视觉风格。 */
export function normalizeDirectorStory(input, { total }) {
  const raw = asObject(input);
  const target = clampTotal(total);
  const characters = arr(raw.characters)
    .map((c, i) => ({ name: text(c?.name, 12) || `角色${i + 1}`, look: text(c?.look ?? c?.appearance, 140) }))
    .slice(0, 4);
  const shots = finalizeShots(raw.shots, characters, target);
  return {
    title: text(raw.title, 16) || '未命名短片',
    logline: text(raw.logline, 80),
    tone: text(raw.tone, 30),
    visualStyle: text(raw.visualStyle, 160),
    setting: text(raw.setting, 160),
    characters,
    shots,
    totalDuration: sumDurations(shots),
  };
}

/** 「百变片场」的分镜：只写内容不写画风；角色只记不随风格改变的特征。 */
export function normalizeStyleStory(input, { total }) {
  const raw = asObject(input);
  const target = clampTotal(total);
  const characters = arr(raw.characters)
    .map((c, i) => ({
      name: text(c?.name, 12) || `角色${i + 1}`,
      identity: text(c?.identity, 40),
      traits: text(c?.traits ?? c?.look, 140),
    }))
    .slice(0, 4);
  const shots = finalizeShots(raw.shots, characters, target);
  const keyIndex = Math.min(shots.length, Math.max(1, Math.round(Number(raw.keyShotIndex) || 0) || Math.min(2, shots.length)));
  return {
    title: text(raw.title, 16) || '未命名故事',
    logline: text(raw.logline, 80),
    setting: text(raw.setting, 160),
    characters,
    shots: shots.map((s) => ({ ...s, event: s.event || text(s.action, 15) })),
    keyShotId: `s${keyIndex}`,
    totalDuration: sumDurations(shots),
  };
}

/**
 * 用户在界面上手动改过的分镜：保留镜头编号，只做清洗和时长限幅（不重新配平，尊重用户的设置）。
 */
export function sanitizeEditedStory(story = {}, { app }) {
  const isStyle = app === 'style-lab';
  const characters = arr(story.characters)
    .map((c, i) => {
      const name = text(c?.name, 12) || `角色${i + 1}`;
      return isStyle ? { name, identity: text(c?.identity, 40), traits: text(c?.traits, 140) } : { name, look: text(c?.look, 140) };
    })
    .slice(0, 4);
  const used = new Set();
  const shots = [];
  for (const raw of arr(story.shots)) {
    const fields = normalizeShotFields(raw);
    if (!fields.action) continue;
    let id = /^s\d+$/.test(raw?.id ?? '') && !used.has(raw.id) ? raw.id : null;
    if (!id) id = nextShotId(shots, arr(story.shots).filter((s) => /^s\d+$/.test(s?.id ?? '')));
    used.add(id);
    shots.push({
      ...fields,
      id,
      title: fields.title || `镜头 ${shots.length + 1}`,
      duration: normalizeFieldValue('duration', fields.duration) ?? SHOT_LIMITS.minShot,
      characters: resolveCast(fields.characters, fields.action, characters),
      ...(isStyle ? { event: fields.event || text(fields.action, 15) } : {}),
    });
  }
  if (shots.length < 2) throw Object.assign(new Error('至少需要 2 个镜头'), { status: 400, userMessage: '至少需要 2 个镜头' });
  if (shots.length > MAX_SHOTS) {
    throw Object.assign(new Error('镜头太多'), { status: 400, userMessage: `最多 ${MAX_SHOTS} 个镜头` });
  }
  const common = {
    title: text(story.title, 16) || '未命名',
    logline: text(story.logline, 80),
    setting: text(story.setting, 160),
    characters,
    shots,
    totalDuration: sumDurations(shots),
  };
  if (isStyle) {
    return { ...common, keyShotId: shots.some((s) => s.id === story.keyShotId) ? story.keyShotId : shots[Math.min(1, shots.length - 1)].id };
  }
  return { ...common, tone: text(story.tone, 30), visualStyle: text(story.visualStyle, 160) };
}

function normalizeFieldValue(field, value) {
  // 空值表示"不改"，而不是"改成默认值"
  if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) return undefined;
  if (field === 'duration') {
    const n = Math.round(Number(value));
    if (!Number.isFinite(n)) return undefined;
    return Math.min(SHOT_LIMITS.maxShot, Math.max(SHOT_LIMITS.minShot, n));
  }
  if (field === 'characters') return arr(value).map((v) => text(v, 12)).filter(Boolean);
  if (field === 'shotSize') return pickShotSize(value);
  const v = text(value, FIELD_MAX[field] ?? 200);
  return v || undefined;
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function nextShotId(...shotLists) {
  let max = 0;
  for (const list of shotLists) {
    for (const s of arr(list)) {
      const n = Number(/^s(\d+)$/.exec(s.id)?.[1]);
      if (n > max) max = n;
    }
  }
  return `s${max + 1}`;
}

/**
 * 把修改方案套到分镜上。
 * 返回 { story, diff, warnings, globalChanges, summary }
 *   diff[i].status: keep（保留原视频）/ update（重拍）/ add（新增）/ remove（删除）
 */
export function applyRevisionPlan(base, plan = {}, { locked = [], knownShotIds = [] } = {}) {
  const story = structuredClone(base);
  const lockedSet = new Set(locked);
  const warnings = arr(plan.warnings).map((w) => text(w, 80)).filter(Boolean);
  const changed = new Map();
  const mark = (id, change) => {
    if (!changed.has(id)) changed.set(id, []);
    changed.get(id).push(change);
  };
  const added = new Set();
  const removed = [];

  // 1) 全局设定
  const g = plan.globalUpdates && typeof plan.globalUpdates === 'object' ? plan.globalUpdates : {};
  const globalChanges = [];
  let lookChanged = false;
  for (const field of ['visualStyle', 'setting', 'tone']) {
    const v = text(g[field], 160);
    if (v && v !== story[field]) {
      globalChanges.push({ field, before: story[field] ?? '', after: v });
      story[field] = v;
      if (field !== 'tone') lookChanged = true;
    }
  }
  const recast = new Set();
  for (const c of arr(g.characters)) {
    const name = text(c?.name, 12);
    const look = text(c?.look, 140);
    if (!name || !look) continue;
    const existing =
      story.characters.find((x) => x.name === name) ?? story.characters.find((x) => x.name.includes(name) || name.includes(x.name));
    if (existing) {
      if (existing.look !== look) {
        globalChanges.push({ field: `人物：${existing.name}`, before: existing.look, after: look });
        existing.look = look;
        recast.add(existing.name);
      }
    } else if (story.characters.length < 4) {
      story.characters.push({ name, look });
      globalChanges.push({ field: `人物：${name}`, before: '', after: look });
      recast.add(name);
    }
  }

  // 2) 逐镜修改
  for (const ch of arr(plan.changes)) {
    const op = ch?.op ?? 'update';
    if (op === 'update') {
      const shot = story.shots.find((s) => s.id === ch.shotId);
      if (!shot) {
        warnings.push(`找不到镜头 ${ch.shotId}，已忽略这条修改`);
        continue;
      }
      if (lockedSet.has(shot.id)) {
        warnings.push(`「${shot.title}」已锁定，没有改动`);
        continue;
      }
      for (const [field, value] of Object.entries(ch.fields ?? {})) {
        if (!EDITABLE_FIELDS.includes(field)) continue;
        const next = normalizeFieldValue(field, value);
        if (next === undefined || same(next, shot[field])) continue;
        mark(shot.id, { field, before: shot[field], after: next });
        shot[field] = next;
      }
      if (shot.characters) shot.characters = resolveCast(shot.characters, shot.action, story.characters);
      if (changed.has(shot.id) && ch.reason) shot.reason = text(ch.reason, 80);
    } else if (op === 'remove') {
      const idx = story.shots.findIndex((s) => s.id === ch.shotId);
      if (idx < 0) continue;
      if (lockedSet.has(ch.shotId)) {
        warnings.push(`「${story.shots[idx].title}」已锁定，没有删除`);
        continue;
      }
      if (story.shots.length <= 2) {
        warnings.push('至少要保留 2 个镜头，没有删除');
        continue;
      }
      removed.push(story.shots[idx]);
      story.shots.splice(idx, 1);
    } else if (op === 'add') {
      if (story.shots.length >= MAX_SHOTS) {
        warnings.push('镜头已经很多了，没有再加');
        continue;
      }
      const fields = normalizeShotFields(ch.shot);
      if (!fields.action) continue;
      const id = nextShotId(story.shots, base.shots, knownShotIds.map((sid) => ({ id: sid })));
      const shot = {
        ...fields,
        id,
        title: fields.title || '新镜头',
        duration: normalizeFieldValue('duration', fields.duration) ?? 5,
        characters: resolveCast(fields.characters, fields.action, story.characters),
        reason: text(ch.reason, 80),
      };
      const afterIdx = story.shots.findIndex((s) => s.id === ch.afterShotId);
      story.shots.splice(afterIdx >= 0 ? afterIdx + 1 : story.shots.length, 0, shot);
      added.add(id);
    }
  }

  // 3) 全局变化波及到的镜头
  for (const shot of story.shots) {
    if (added.has(shot.id)) continue;
    const affectedByCast = shot.characters?.some((n) => recast.has(n));
    if (!lookChanged && !affectedByCast) continue;
    if (lockedSet.has(shot.id)) {
      warnings.push(`「${shot.title}」已锁定，会保留旧设定，可能和其他镜头不一致`);
      continue;
    }
    mark(shot.id, { field: lookChanged ? 'global' : 'cast', before: '', after: lookChanged ? '整体设定变化' : '人物外观变化' });
  }

  story.totalDuration = sumDurations(story.shots);
  if (story.totalDuration < TOTAL_LIMITS.min || story.totalDuration > TOTAL_LIMITS.max) {
    warnings.push(`改完后总时长 ${story.totalDuration} 秒，超出活动建议的 ${TOTAL_LIMITS.min}–${TOTAL_LIMITS.max} 秒`);
  }

  const diff = [
    ...story.shots.map((s) => ({
      shotId: s.id,
      title: s.title,
      status: added.has(s.id) ? 'add' : changed.has(s.id) ? 'update' : 'keep',
      changes: changed.get(s.id) ?? [],
      locked: lockedSet.has(s.id),
    })),
    ...removed.map((s) => ({ shotId: s.id, title: s.title, status: 'remove', changes: [], locked: false })),
  ];
  const redo = diff.filter((d) => d.status === 'update' || d.status === 'add').length;
  const summary = text(plan.summary, 140) || (redo ? `重拍 ${redo} 个镜头，其余保留` : '这条意见没有带来画面上的改动');
  return { story, diff, warnings: [...new Set(warnings)], globalChanges, summary };
}
