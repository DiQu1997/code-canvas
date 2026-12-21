// 讲解模板：一轮里的事件 → 右栏的卡片。每张卡片的句子由事件里的数填出来，句子后面的出处是 refs.json 里的名字
// （构建时逐字取出那几行，并核对里面确有那句代码）。这里不写任何一个池子大小专属的句子。
//
// 词照 story.md 第 10 节：槽 = KV 池里一个 token 的位置（源码叫 page），行 = req_to_token 的一行（源码叫 slot）；
// 发射 = 把一次前向交给 GPU；剔 = 从运行批里拿掉；释放 = 请求结束后离开。

const list = (xs) => xs.join('、');
const span = (slots) => {
  if (!slots.length) return '';
  const runs = [];
  for (const s of slots) {
    const last = runs[runs.length - 1];
    if (last && s === last[1] + 1) last[1] = s; else runs.push([s, s]);
  }
  return runs.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join('、');
};
const num = (x) => (Number.isInteger(x) ? String(x) : String(Math.round(x * 1e6) / 1e6));

// 一个小站里的事件 → 卡片。
// ctx: { pool, state（这一站的状态）, all（这一轮的全部事件，查前后文用）, roundEnd / prevRound（这一轮、上一轮结束时的状态）,
//        first（是不是这一轮的第一站）, describeNode(节点) }
export function cards(events, ctx) {
  const out = [], all = ctx.all, st = ctx.state;
  const byRid = (t) => Object.fromEntries(all.filter((e) => e.t === t).map((e) => [e.rid, e]));
  const price = byRid('price'), reserve = byRid('reserve'), verdict = byRid('verdict');
  const matched = byRid('match');
  let i = 0;
  const next = () => events[i + 1];

  for (i = 0; i < events.length; i++) {
    const e = events[i], at = all.indexOf(e);
    if (e.t === 'arrive') out.push(arrive(e, ctx));
    else if (e.t === 'ledger') out.push(ledger(e));
    else if (e.t === 'match') out.push(candidate(e, price[e.rid], reserve[e.rid], verdict[e.rid], ctx));
    else if (e.t === 'evict') {
      // 逐出有两个来处：排 decode 前的那次检查，或者给 prefill 分槽时分配器自己要
      const after = all.slice(at + 1).find((x) => x.t === 'check_decode' || x.t === 'launch');
      out.push(evict(e, after, ctx));
    } else if (e.t === 'launch') {
      const chk = all.slice(0, at).reverse().find((x) => x.t === 'check_decode');
      out.push(launch(e, e.mode === 'decode' ? chk : null, matched, st, all));
    } else if (e.t === 'leave_batch') out.push(leave(e, ctx));
    else if (e.t === 'result') {
      const cps = [];
      while (next() && next().t === 'checkpoint') cps.push(events[++i].rid);
      out.push(result(e, cps, st));
    } else if (e.t === 'release') {
      // 同一步结果里结束的几条请求合成一张卡（它们之间只隔着还槽的记录）
      const rel = events.filter((x) => x.t === 'release');
      if (rel[0] === e) out.push(release(rel, all.find((x) => x.t === 'send'), ctx));
    } else if (e.t === 'idle') out.push(idle(e));
    else if (['price', 'reserve', 'verdict', 'check_decode', 'free', 'send', 'checkpoint'].includes(e.t)) continue; // 并进了别的卡片
    else out.push({ tone: 'warn', title: `没有模板的事件：${e.t}`, lines: [JSON.stringify(e)], refs: [] });
  }

  // 等待队列里有人，这一轮却没建账本：在这一轮的第一站先交代
  const end = ctx.roundEnd;
  if (ctx.first && end.waiting.length && !all.some((e) => e.t === 'ledger')) {
    if (ctx.prevRound && ctx.prevRound.batch_is_full) {
      const lines = [`等待队列里有 ${list(end.waiting)}，但运行批标着“已满”（上次有人被拒时立的旗）：这一轮挑 prefill 一开头就返回，不建账本。`];
      lines.push(end.batch_is_full ? '要等有请求离开运行批，这面旗才放下。' : '这一轮有请求离开了运行批，旗已经放下：下一轮会重新算账。');
      out.unshift({ tone: 'wait', title: `${list(end.waiting)} 还在等，这一轮不算账`, lines, refs: ['no_ledger', 'full_flag'] });
    } else out.unshift({ tone: 'warn', title: '有人在等却没算账（没有模板）', lines: [JSON.stringify(end.waiting)], refs: [] });
  }
  return out;
}

// 小站的名字
export function stopTitle(stop, events) {
  const kind = stop.kind;
  if (kind === 'arrive') return `${list(events.filter((e) => e.t === 'arrive').map((e) => e.rid))} 到达`;
  if (kind.startsWith('price:')) return `给 ${kind.slice(6)} 算账`;
  if (kind === 'evict') return '逐出';
  if (kind === 'launch') { const l = events.find((e) => e.t === 'launch'); return `发射 ${l.mode}`; }
  if (kind === 'idle') return '空转';
  return events.some((e) => e.t === 'result') ? '处理上一步的结果' : '收尾';
}

function arrive(e, ctx) {
  const N = ctx.pool, p = e.prompt_len;
  if (e.refused) {
    return {
      tone: 'bad', title: `${e.rid} 到达：提示太长，记为失败`,
      lines: [
        `${e.rid} 的提示有 ${p} 个 token。这个池子允许的最长提示是 池子 − 6 = ${N - 6} 个，超了。`,
        `它不在门口被丢掉：提示被换成 1 个占位 token，照常排队、走一趟 prefill，等处理结果时才以失败结束。`,
      ],
      refs: ['input_limit', 'validate', 'abort_stub'],
    };
  }
  if (e.max_new < e.asked) {
    return {
      tone: 'warn', title: `${e.rid} 到达：最多只让出 ${e.max_new} 个`,
      lines: [
        `${e.rid} 的提示有 ${p} 个 token，想要最多出 ${e.asked} 个。`,
        `进门时就按池子大小把输出上限裁了：池子 ${N} − 提示 ${p} − 1 页 − 1 = ${e.max_new}。它进等待队列。`,
      ],
      refs: ['clip_context', 'clip_memory'],
    };
  }
  return {
    tone: 'in', title: `${e.rid} 到达`,
    lines: [`${e.rid} 的提示有 ${p} 个 token，最多出 ${e.asked} 个（池子 ${N} 槽装得下，上限没被裁）。它进等待队列。`],
    refs: ['clip_memory'],
  };
}

function ledger(e) {
  const lines = ['等待队列里有人、运行批没标“已满”，所以这一轮要挑 prefill：新建一本账。账不跨轮，每次从头算。'];
  if (e.running.length) {
    for (const r of e.running) {
      lines.push(`${r.rid} 已经在跑、还可能再出 ${r.left} 个：先替它预留 ${r.left} × new_token_ratio ${num(e.ratio)} = ${num(r.offset)}。`);
    }
  } else lines.push('运行批是空的，不用替谁预留：总预留从 0 开始。');
  return { tone: 'ledger', title: '新建账本', lines, refs: e.running.length ? ['no_ledger', 'new_ledger', 'running_reserve', 'running_offset'] : ['no_ledger', 'new_ledger', 'running_reserve'] };
}

function candidate(m, p, r, v, ctx) {
  const lines = [], refs = ['match_call'];
  if (m.prefix_len === 0) lines.push(`先在前缀树里找 ${m.rid} 的提示：没有可复用的前缀，${p ? p.extend + ' 个 token ' : ''}全部要新算。`);
  else if (m.split) {
    lines.push(`先在前缀树里找 ${m.rid} 的提示：前 ${m.prefix_len} 个 token 树里已经有了。原来那个节点比 ${m.prefix_len} 长，被劈成两段——前 ${m.prefix_len} 个成为新的父节点，剩下的留在原节点。`);
    refs.push('split');
  } else lines.push(`先在前缀树里找 ${m.rid} 的提示：前 ${m.prefix_len} 个 token 树里已经有了，正好停在一个节点的末尾，不用劈。`);
  if (!p) return { tone: 'warn', title: `${m.rid}：匹配了，没有算账`, lines, refs };
  lines.push(`要价 = 要新算的 ${p.extend} + 最多再出的 ${p.max_new} + 1 页余量 = ${p.charge}。`);
  lines.push(`余额 = 空槽 ${p.free} + 可逐出 ${p.evictable} − 已预留 ${num(p.total_offset)} = ${num(p.remaining)}。${m.prefix_len ? `算余额时 ${m.rid} 命中的那一段被临时锁住，不算可逐出。` : ''}`);
  refs.push('charge', 'temp_lock', 'balance', 'strict');
  if (p.ok) {
    lines.push(`${p.charge} < ${num(p.remaining)}，放行。记账：立即占 += ${r.extend} + 1 = ${r.immediate}，总预留 += ${r.immediate} + ${r.max_new}；现在总预留 ${num(r.total_offset)}、立即占 ${num(r.current_offset)}。`);
    refs.push('reserve');
    if (v && v.result === 'NO_TOKEN') {
      lines.push('记完这一笔余额已经见底（两个余额都要大于 0 才继续收），这一轮不再看下一个候选。');
      refs.push('has_capacity');
    }
    return { tone: 'ok', title: `给 ${m.rid} 算账：放行`, lines, refs };
  }
  lines.push(`${p.charge} < ${num(p.remaining)} 不成立（要严格小于），被拒。${m.rid} 留在等待队列。`);
  return { tone: 'bad', title: `给 ${m.rid} 算账：被拒`, lines, refs };
}

function launch(e, chk, matched, st, events) {
  if (e.mode === 'prefill') {
    const lines = e.rids.map((rid, k) => {
      const pre = matched[rid] ? matched[rid].prefix_len : 0;
      return `${rid} 拿行 ${e.rows[k]}${pre ? `，前 ${pre} 个位置抄树里已有的槽号` : ''}，要新算的 ${e.slots[k].length} 个位置拿新槽 ${span(e.slots[k])}。`;
    });
    lines.push('空闲行从列表尾部拿，空闲槽从队列头部切。');
    const idle = st.running_batch.filter((r) => !e.rids.includes(r));
    const refs = ['rows_tail', 'slots_head', 'write_rows'];
    if (idle.length) {
      lines.push(`这一轮有新的 prefill 可发，就先发它：运行批里的 ${list(idle)} 这一轮不 decode。`);
      refs.push('prefill_first');
    }
    return { tone: 'go', title: `发射 prefill：${list(e.rids)}`, lines, refs };
  }
  const lines = [];
  const evicted = events.some((x) => x.t === 'evict' && x.evicted);
  if (chk && !evicted) lines.push(`排 decode 前先查够不够：要 ${e.rids.length} 个新槽，空闲 ${chk.free} 个，够。`);
  lines.push(`每条 1 个新槽，从空闲队列头部拿：${e.rids.map((rid, k) => `${rid} 拿槽 ${e.slots[k][0]}`).join('，')}。`);
  return { tone: 'go', title: `发射 decode：${list(e.rids)}`, lines, refs: evicted ? ['slots_head'] : ['check_decode', 'slots_head'] };
}

function evict(e, after, ctx) {
  if (!e.evicted || !after) return { tone: 'warn', title: '逐出（没有模板的情形）', lines: [JSON.stringify(e)], refs: [] };
  const forPrefill = after.t === 'launch';
  if (forPrefill && after.mode !== 'prefill') return { tone: 'warn', title: '逐出（没有模板的情形）', lines: [JSON.stringify(e)], refs: [] };
  const need = forPrefill ? after.slots.flat().length : after.rids.length;
  const lines = [forPrefill
    ? `给 ${list(after.rids)} 的 prefill 分槽时：要 ${need} 个新槽，空闲只有 ${e.free_before} 个，不够，分配器先向前缀树要。`
    : `排 decode 前检查：要 ${need} 个新槽，空闲只有 ${e.free_before} 个，不够，向前缀树要。`];
  for (const n of e.nodes) {
    lines.push(`逐出只从没上锁的叶子下手，先挑最久没用的：${ctx.describeNode(n)}（${n.slots.length} 个 token，槽 ${span(n.slots)}）被摘掉，槽号接到空闲队列的尾部。`);
  }
  lines.push(e.evicted > e.short ? `只缺 ${e.short} 个，但一片叶子是整片摘的，所以一下还回 ${e.evicted} 个。` : `正好还回 ${e.evicted} 个。`);
  return { tone: 'evict', title: `逐出：还回 ${e.evicted} 个槽`, lines, refs: [forPrefill ? 'alloc_evicts' : 'check_decode', 'evict_heap', 'lru', 'free_tail'] };
}

function leave(e, ctx) {
  const lines = e.rids.map((rid) => {
    const k = ctx.roundEnd.reqs[rid].max_new, had = ctx.prevRound.reqs[rid].outputs;
    return `${rid} 已确认 ${had} 个输出，还有 1 个在途，算上它就到上限 ${k} 了：从运行批里剔掉，不再给它发射。`;
  });
  return { tone: 'leave', title: `${list(e.rids)} 剔出运行批`, lines, refs: ['finishing', 'by_length'] };
}

function result(e, checkpoints, st) {
  const lines = [], refs = [];
  const gone = e.rids.filter((_, k) => !e.live[k]), live = e.rids.filter((_, k) => e.live[k]);
  if (e.mode === 'prefill') {
    if (live.length) {
      lines.push(`上一轮发射的 prefill 有结果了：${list(live)}${live.length > 1 ? ' 各' : ' '}得到第 1 个输出 token。`);
      refs.push('result_prefill');
    }
    if (checkpoints.length) {
      lines.push(`${list(checkpoints)} 的提示段这时进树（checkpoint）；锁挪到它自己的节点上，所以新进树的这一段直接记在“受保护”那本账上。`);
      refs.push('checkpoint', 'lock_moves');
    }
  } else if (live.length) {
    lines.push(`上一轮发射的 decode 有结果了：${live.map((rid) => `${rid} 已出 ${st.reqs[rid].outputs} 个`).join('，')}。`);
    refs.push('result_decode');
  }
  if (gone.length) {
    lines.push(`${list(gone)} 在这一步发射之后已经离开，它那一行结果不记。`);
    refs.push('still_in_batch');
  }
  return { tone: 'result', title: `处理上一步的结果（${e.mode}）`, lines, refs };
}

function release(rel, sent, ctx) {
  const lines = [], refs = [];
  const done = rel.filter((r) => r.reason === 'FINISH_LENGTH'), failed = rel.filter((r) => r.reason !== 'FINISH_LENGTH');
  if (done.length) {
    const k = done[0].outputs;
    lines.push(`${list(done.map((r) => r.rid))} 出满 ${k} 个，按长度结束。先把结果发给 Detokenizer，再释放。`);
    lines.push(`释放时，${k - 1} 个算过 K/V 的输出 token 作为一片叶子挂进树（第 ${k} 个只是采样出来、没被前向过，没有 K/V）；行还回空闲行表；锁解开，它在树里的 token 从“受保护”回到“可逐出”。`);
    refs.push('finish', 'send_then_free', 'release', 'tree_keeps');
  }
  if (failed.length) {
    lines.push(`${list(failed.map((r) => r.rid))} 以失败结束（进门时就记下了）。它那 1 个占位 token 的行照常释放。`);
    refs.push('release');
  }
  if (sent) lines.push(`这一轮发给 Detokenizer 一包：${list(sent.rids)}。`);
  return { tone: failed.length && !done.length ? 'bad' : 'done', title: `${list(rel.map((r) => r.rid))} 结束`, lines, refs };
}

function idle(e) {
  return {
    tone: 'idle', title: '空转',
    lines: [`没有可发射的，也没有上一步的结果要处理：空转。new_token_ratio 重置为 ${num(e.ratio)}。`],
    refs: ['idle', 'ratio_reset'],
  };
}
