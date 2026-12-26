/* Storyboard plan: the shape the planner returns, the prompt that asks for it, and the
   brief handed to the After Effects agent. Shared by the browser (window.ASPECT_PLAN)
   and the /api/plan function (require), so both sides agree on one definition. */
(function (root) {
  'use strict';

  // JSON Schema for structured output. Every object lists all its keys as required
  // and forbids extras, which is what the Claude API needs for a guaranteed shape.
  const PLAN_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'summary', 'width', 'height', 'fps', 'shots', 'missing_skills', 'open_questions'],
    properties: {
      title: { type: 'string', description: 'Short name for the piece.' },
      summary: { type: 'string', description: 'One or two sentences on what the finished video shows.' },
      width: { type: 'integer', description: 'Composition width in pixels. 1920 if the storyboard does not say.' },
      height: { type: 'integer', description: 'Composition height in pixels. 1080 if the storyboard does not say.' },
      fps: { type: 'number', description: 'Frame rate. 30 if the storyboard does not say.' },
      shots: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['number', 'start_seconds', 'duration_seconds', 'description', 'media_query', 'on_screen_text', 'skills', 'settings', 'transition_out', 'gap'],
          properties: {
            number: { type: 'integer' },
            start_seconds: { type: 'number' },
            duration_seconds: { type: 'number' },
            description: { type: 'string', description: 'What the viewer sees in this shot.' },
            media_query: { type: 'string', description: 'What to look for in the media library: subject, action, framing. Empty when the shot needs no footage.' },
            on_screen_text: { type: 'string', description: 'Exact text shown on screen, or empty.' },
            skills: { type: 'array', items: { type: 'string' }, description: 'Exact skill names from the catalog used inside this shot.' },
            settings: { type: 'string', description: 'The values those skills need, taken from the storyboard: text, direction, timing, colors.' },
            transition_out: { type: 'string', description: 'Exact name of the transition skill into the next shot, or "Cut".' },
            gap: { type: 'string', description: 'What this shot asks for that no catalog skill covers. Empty when fully covered.' }
          }
        }
      },
      missing_skills: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'why', 'shots'],
          properties: {
            name: { type: 'string', description: 'Proposed name for a skill that should exist.' },
            why: { type: 'string', description: 'What it would do and why this storyboard needs it.' },
            shots: { type: 'array', items: { type: 'integer' }, description: 'Shot numbers that need it. Empty when the whole piece does.' }
          }
        }
      },
      open_questions: { type: 'array', items: { type: 'string' }, description: 'Things the storyboard leaves unclear, including any timing you had to estimate.' }
    }
  };

  const text = v => (v == null ? '' : String(v)).trim();
  const num = (v, fallback) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : fallback; };
  const skillKey = name => text(name).toLowerCase().replace(/^\d+\s+/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  // Catalog lines the planner reads: "- 013 Lower Third (Technique): Creates an animated…".
  function catalogText(skills) {
    if (!skills.length) return '(no skills in the catalog yet)';
    return skills.map(s => `- ${text(s.name)} (${text(s.type) || 'Technique'}): ${text(s.description) || 'No description.'}`).join('\n');
  }

  const SYSTEM_PROMPT = [
    'You plan After Effects edits for an AI agent. You receive a storyboard or creative brief and a catalog of skills the agent already knows. A separate agent with After Effects, the Aspect media library and these skills will build the project from your plan, so the plan has to be specific enough to follow without the storyboard in hand.',
    '',
    'Break the storyboard into shots. A shot is one continuous visual beat. For each shot:',
    '- Describe what the viewer sees.',
    '- Write a media query: what to look for in the footage library (subject, action, framing). Leave it empty for shots built only from graphics or text.',
    '- Copy on-screen text exactly as the storyboard gives it.',
    '- Choose the catalog skills used inside the shot. A shot can use several, for example a layout plus a lower third. Use the exact catalog names. Use none when plain footage on the timeline is all the shot needs.',
    '- Put the values those skills need under settings, using only what the storyboard states.',
    '- Name the transition skill that leads into the next shot, or "Cut".',
    '- If the shot asks for something no catalog skill covers, say what under gap. Do not stretch a skill to cover something its description does not mention.',
    '',
    'Then list the skills that should exist but do not. Include technique gaps from individual shots and also pipeline steps the whole piece depends on when the catalog has no skill for them: finding and importing media, setting up the project and composition, assembling shots into one timeline, audio, and rendering and checking the output. Give each a short name in the style of the catalog.',
    '',
    'Use the timing the storyboard gives. When it gives none, estimate sensible durations and say so under open questions. List anything else a person would need to answer before the build.'
  ].join('\n');

  function userPrompt(title, storyboardText, skills, hasFile) {
    return [
      '<skill_catalog>', catalogText(skills), '</skill_catalog>', '',
      title ? `Storyboard title: ${title}` : '',
      hasFile ? 'The storyboard is in the attached file.' : '',
      storyboardText ? `<storyboard>\n${storyboardText}\n</storyboard>` : '', '',
      'Plan this storyboard.'
    ].filter((line, i, all) => line !== '' || all[i - 1] !== '').join('\n');
  }

  // For planning without the built-in planner: one prompt any agent can answer with JSON.
  function manualPrompt(title, storyboardText, skills) {
    return [
      SYSTEM_PROMPT, '',
      userPrompt(title, storyboardText || '(paste or attach the storyboard here)', skills, false), '',
      'Reply with one JSON object and nothing else, matching this JSON Schema:',
      JSON.stringify(PLAN_SCHEMA)
    ].join('\n');
  }

  // Accepts the planner's output or pasted JSON and returns a plan the dashboard can trust:
  // right types, shots numbered and timed in order, skill names matched to the catalog.
  function normalizePlan(raw, skills) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.shots) || !raw.shots.length) {
      throw new Error('The plan needs at least one shot.');
    }
    const byKey = new Map((skills || []).map(s => [skillKey(s.name), s.name]));
    const match = name => byKey.get(skillKey(name)) || null;
    let clock = 0;
    const shots = raw.shots.map((s, i) => {
      const shot = s && typeof s === 'object' ? s : {};
      const duration = num(shot.duration_seconds, 3) || 3;
      const start = Math.round(clock * 100) / 100;
      clock += duration;
      const unknown = [];
      const used = [];
      (Array.isArray(shot.skills) ? shot.skills : []).forEach(name => {
        const found = match(name);
        if (found) { if (!used.includes(found)) used.push(found); }
        else if (text(name)) unknown.push(text(name));
      });
      const transition = text(shot.transition_out);
      const transitionSkill = transition && !/^cut$/i.test(transition) ? match(transition) : null;
      if (transition && !/^cut$/i.test(transition) && !transitionSkill) unknown.push(transition);
      const gapParts = [text(shot.gap)];
      if (unknown.length) gapParts.push(`Not in the catalog: ${unknown.join(', ')}.`);
      return {
        number: i + 1,
        start_seconds: start,
        duration_seconds: Math.round(duration * 100) / 100,
        description: text(shot.description),
        media_query: text(shot.media_query),
        on_screen_text: text(shot.on_screen_text),
        skills: used,
        settings: text(shot.settings),
        transition_out: transitionSkill || 'Cut',
        gap: gapParts.filter(Boolean).join(' ')
      };
    });
    const oldNumbers = raw.shots.map((s, i) => Number(s && s.number) || i + 1);
    return {
      title: text(raw.title),
      summary: text(raw.summary),
      width: Math.round(num(raw.width, 1920)) || 1920,
      height: Math.round(num(raw.height, 1080)) || 1080,
      fps: num(raw.fps, 30) || 30,
      shots,
      missing_skills: (Array.isArray(raw.missing_skills) ? raw.missing_skills : []).map(m => ({
        name: text(m && m.name),
        why: text(m && m.why),
        shots: (Array.isArray(m && m.shots) ? m.shots : []).map(n => oldNumbers.indexOf(Number(n)) + 1).filter(n => n > 0)
      })).filter(m => m.name),
      open_questions: (Array.isArray(raw.open_questions) ? raw.open_questions : []).map(text).filter(Boolean)
    };
  }

  const clockText = seconds => {
    const total = Math.max(0, Math.round(seconds));
    return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
  };
  const totalSeconds = plan => plan.shots.reduce((sum, s) => sum + s.duration_seconds, 0);
  const shotSkills = shot => shot.skills.concat(shot.transition_out !== 'Cut' ? [shot.transition_out] : []);
  function planSkills(plan) {
    const seen = [];
    plan.shots.forEach(s => shotSkills(s).forEach(n => { if (!seen.includes(n)) seen.push(n); }));
    return seen;
  }

  // Results are kept per shot number: 'match', 'partial' or 'miss'. Adherence counts a
  // partial as half, over the shots that have been scored. Null until one is scored.
  function adherence(plan, results) {
    const scored = plan.shots.map(s => (results || {})[s.number]).filter(Boolean);
    if (!scored.length) return null;
    const points = scored.reduce((sum, r) => sum + (r === 'match' ? 1 : r === 'partial' ? 0.5 : 0), 0);
    return Math.round(points / scored.length * 100);
  }

  // The prompt handed to the agent that has After Effects open.
  function agentBrief(plan, title) {
    const lines = [
      `Build "${title || plan.title || 'Untitled storyboard'}" in After Effects from this plan.`,
      '',
      plan.summary,
      '',
      `Composition: ${plan.width} x ${plan.height}, ${plan.fps} fps, ${clockText(totalSeconds(plan))} total (${Math.round(totalSeconds(plan) * 100) / 100} s).`,
      '',
      'How to work:',
      '1. Find media first. For every shot with a media query, search the Aspect library with the Aspect CLI, choose the best clip, and note its path on the mounted Aspect drive. Report any shot with no good match before building.',
      '2. Create one project. Import the chosen clips into a Footage folder.',
      '3. Build each shot as its own composition named SHOT_01, SHOT_02 and so on, following the named skill. Keep text, shapes and timing editable.',
      '4. Assemble a MASTER composition with the shots in order at the start times below. Apply each transition where one shot hands over to the next. Leave no gaps or blank frames.',
      '5. Save the project, render MASTER to MP4, and check the render against the shot list.',
      '',
      'Shots:'
    ];
    plan.shots.forEach(s => {
      lines.push('', `Shot ${s.number} (${clockText(s.start_seconds)} to ${clockText(s.start_seconds + s.duration_seconds)}, ${s.duration_seconds} s)`);
      lines.push(`- Shows: ${s.description}`);
      if (s.media_query) lines.push(`- Media to find: ${s.media_query}`);
      if (s.on_screen_text) lines.push(`- On-screen text: ${s.on_screen_text}`);
      lines.push(`- Skills: ${s.skills.length ? s.skills.join(', ') : 'none, plain footage on the timeline'}`);
      if (s.settings) lines.push(`- Settings: ${s.settings}`);
      lines.push(`- Into next shot: ${s.transition_out}`);
      if (s.gap) lines.push(`- No skill covers: ${s.gap} Do your best and say how you handled it.`);
    });
    if (plan.open_questions.length) {
      lines.push('', 'Unanswered in the storyboard (use your judgment and say what you chose):');
      plan.open_questions.forEach(q => lines.push(`- ${q}`));
    }
    lines.push('', 'When you finish, report for each shot whether it matches, partly matches or misses the plan, and the total tokens used.');
    return lines.join('\n');
  }

  const api = { PLAN_SCHEMA, SYSTEM_PROMPT, userPrompt, manualPrompt, normalizePlan, adherence, agentBrief, clockText, totalSeconds, shotSkills, planSkills, skillKey };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ASPECT_PLAN = api;
})(typeof window !== 'undefined' ? window : this);
