const SPECIALIST_ORDER = ["correctness", "security", "quality", "tests"];

function extractResponsesInputInfo(body) {
  const systemPrompt = typeof body?.instructions === "string" ? body.instructions : "";
  const input = Array.isArray(body?.input) ? body.input : [];
  const tools = (Array.isArray(body?.tools) ? body.tools : [])
    .map((t) => t?.name || t?.function?.name)
    .filter(Boolean);

  let latestUserText = "";
  let allUserText = "";
  const toolOutputs = [];
  let assistantTurnCount = 0;

  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    if (item.role === "user") {
      let text = "";
      if (typeof item.content === "string") {
        text = item.content;
      } else if (Array.isArray(item.content)) {
        text = item.content
          .map((part) => part?.text || part?.input_text || "")
          .join("\n");
      }
      if (text) {
        latestUserText = text;
        allUserText += `\n${text}`;
      }
    } else if (item.role === "assistant" || item.type === "function_call") {
      assistantTurnCount += 1;
    } else if (item.type === "function_call_output") {
      toolOutputs.push({
        callId: item.call_id,
        output: typeof item.output === "string" ? item.output : JSON.stringify(item.output ?? ""),
      });
    }
  }

  return {
    systemPrompt,
    tools,
    latestUserText,
    allUserText,
    toolOutputs,
    turnIndex: toolOutputs.length,
    assistantTurnCount,
    promptCacheKey: body?.prompt_cache_key || "",
  };
}

function extractChatCompletionsInfo(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const tools = (Array.isArray(body?.tools) ? body.tools : [])
    .map((t) => t?.function?.name || t?.name)
    .filter(Boolean);

  const systemParts = [];
  let latestUserText = "";
  let allUserText = "";
  const toolOutputs = [];
  let assistantTurnCount = 0;

  for (const m of messages) {
    if (!m || typeof m !== "object") continue;
    const text =
      typeof m.content === "string"
        ? m.content
        : Array.isArray(m.content)
          ? m.content.map((p) => p?.text || "").join("\n")
          : "";
    if (m.role === "system" || m.role === "developer") {
      systemParts.push(text);
    } else if (m.role === "user") {
      if (text) {
        latestUserText = text;
        allUserText += `\n${text}`;
      }
    } else if (m.role === "assistant") {
      assistantTurnCount += 1;
    } else if (m.role === "tool") {
      toolOutputs.push({
        callId: m.tool_call_id,
        output: text,
      });
    }
  }

  return {
    systemPrompt: systemParts.join("\n"),
    tools,
    latestUserText,
    allUserText,
    toolOutputs,
    turnIndex: toolOutputs.length,
    assistantTurnCount,
    promptCacheKey: body?.prompt_cache_key || "",
  };
}

function extractAnthropicInfo(body) {
  const systemPrompt =
    typeof body?.system === "string"
      ? body.system
      : Array.isArray(body?.system)
        ? body.system.map((s) => s?.text || "").join("\n")
        : "";
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const tools = (Array.isArray(body?.tools) ? body.tools : [])
    .map((t) => t?.name)
    .filter(Boolean);

  let latestUserText = "";
  let allUserText = "";
  const toolOutputs = [];
  let assistantTurnCount = 0;

  for (const m of messages) {
    if (!m || typeof m !== "object") continue;
    if (m.role === "user") {
      if (typeof m.content === "string") {
        latestUserText = m.content;
        allUserText += `\n${m.content}`;
      } else if (Array.isArray(m.content)) {
        const textParts = [];
        for (const block of m.content) {
          if (block?.type === "tool_result") {
            const outText =
              typeof block.content === "string"
                ? block.content
                : Array.isArray(block.content)
                  ? block.content.map((c) => c?.text || "").join("\n")
                  : JSON.stringify(block.content ?? "");
            toolOutputs.push({
              callId: block.tool_use_id,
              output: outText,
            });
          } else if (block?.text) {
            textParts.push(block.text);
          }
        }
        if (textParts.length > 0) {
          latestUserText = textParts.join("\n");
          allUserText += `\n${latestUserText}`;
        }
      }
    } else if (m.role === "assistant") {
      assistantTurnCount += 1;
    }
  }

  return {
    systemPrompt,
    tools,
    latestUserText,
    allUserText,
    toolOutputs,
    turnIndex: toolOutputs.length,
    assistantTurnCount,
    promptCacheKey: "",
  };
}

function detectPhaseAndSpecialist(info) {
  const { systemPrompt, tools, latestUserText, allUserText, promptCacheKey } = info;

  for (const kind of SPECIALIST_ORDER) {
    if (
      systemPrompt.includes(`You are the ${kind} specialist investigator`) ||
      promptCacheKey.includes(`.specialist.${kind}.`)
    ) {
      return { phase: "specialist", specialist: kind };
    }
  }
  if (tools.includes("submit_findings_report")) {
    for (const kind of SPECIALIST_ORDER) {
      if (systemPrompt.toLowerCase().includes(`${kind} specialist`)) {
        return { phase: "specialist", specialist: kind };
      }
    }
    return { phase: "specialist", specialist: "correctness" };
  }

  if (systemPrompt.includes("You write a context checkpoint for a pull request agent")) {
    return { phase: "compaction", specialist: null };
  }

  if (
    systemPrompt.includes("repository policy rules") ||
    latestUserText.includes('Return JSON matching {"yes":') ||
    allUserText.includes("<policy_rules>")
  ) {
    return { phase: "bound_policy_judge", specialist: null };
  }

  if (
    promptCacheKey.includes("ci_summary") ||
    systemPrompt.includes("CI failure") ||
    systemPrompt.includes("condense failed CI")
  ) {
    return { phase: "ci_summary", specialist: null };
  }

  if (tools.includes("submitDescription") || systemPrompt.includes("submitDescription")) {
    return { phase: "description", specialist: null };
  }

  if (tools.includes("submitVerification") || systemPrompt.includes("submitVerification")) {
    return { phase: "verification", specialist: null };
  }

  if (tools.includes("submitTriage") || systemPrompt.includes("submitTriage")) {
    return { phase: "triage", specialist: null };
  }

  if (
    tools.includes("submit_specialist_brief") ||
    tools.includes("publish_summary") ||
    tools.includes("publish_thread") ||
    systemPrompt.includes("lead reviewer orchestrating")
  ) {
    if (
      latestUserText.startsWith("Synthesize the final pull request review") ||
      latestUserText.includes("Review summary validation failed") ||
      latestUserText.includes("Inline review comment publication failed") ||
      latestUserText.includes("Call publish_summary")
    ) {
      if (latestUserText.includes("Review summary validation failed")) {
        return { phase: "synthesis", subphase: "repair_summary", specialist: null };
      }
      if (latestUserText.includes("Inline review comment publication failed")) {
        return { phase: "synthesis", subphase: "publish_recovery", specialist: null };
      }
      return { phase: "synthesis", specialist: null };
    }
    if (
      latestUserText.startsWith("Judge the ") ||
      latestUserText.includes("<specialist_report")
    ) {
      const m = latestUserText.match(/Judge the (\w+) specialist report/);
      return { phase: "judgment", specialist: null, judgmentSpecialist: m ? m[1] : null };
    }
    return { phase: "recon", specialist: null };
  }

  if (tools.includes("execute")) {
    return { phase: "ask", specialist: null };
  }

  return { phase: "default", specialist: null };
}

export class FakeModelServer {
  constructor({ config = {}, advanceClock, waitBarrier }) {
    this.advanceClock = advanceClock || (async () => {});
    this.waitBarrier = waitBarrier || (async () => {});
    this.exchanges = [];
    this.seq = 0;
    this.responseIdSeq = 1;
    this.resetState(config);
  }

  resetState(config = {}) {
    this.rules = (config.rules || []).map((r, idx) => this.normalizeRule(r, idx + 1));
    this.defaultBehavior = config.defaultBehavior || "auto";
  }

  normalizeRule(rule, idNum) {
    const match = rule.match || {};
    const respond = rule.respond || {};
    return {
      ...rule,
      id: rule.id || `model-rule-${idNum}`,
      phase: match.phase ?? rule.phase ?? null,
      specialist: match.specialist ?? rule.specialist ?? null,
      turnIndex: match.turnIndex ?? rule.turnIndex ?? null,
      promptContains: match.promptContains ?? rule.promptContains ?? null,
      barrier: respond.holdBarrier ?? respond.barrier ?? rule.holdBarrier ?? rule.barrier ?? null,
      delayMs: respond.delayMs ?? rule.delayMs ?? 0,
      sequence: Array.isArray(respond.sequence)
        ? respond.sequence
        : Array.isArray(rule.sequence)
          ? rule.sequence
          : null,
      respond: rule.respond || rule,
      _id: idNum,
      _matchedCount: 0,
      _seqCursor: 0,
    };
  }

  program(patch = {}) {
    if (patch.clearRules) {
      this.rules = [];
    }
    if (Array.isArray(patch.setRules)) {
      this.rules = patch.setRules.map((r, idx) => this.normalizeRule(r, idx + 1));
    }
    const rulesToAdd = patch.addRules || patch.rules;
    if (Array.isArray(rulesToAdd)) {
      const normalized = rulesToAdd.map((r, idx) =>
        this.normalizeRule(r, this.rules.length + idx + 1),
      );
      this.rules = [...normalized, ...this.rules];
    }
  }

  findMatchingRule(phase, subphase, specialist, turnIndex, allText) {
    for (const rule of this.rules) {
      if (rule.times != null && rule._matchedCount >= rule.times) continue;

      if (rule.phase) {
        const phases = Array.isArray(rule.phase) ? rule.phase : [rule.phase];
        const phaseMatches =
          phases.includes(phase) || (subphase && phases.includes(subphase));
        if (!phaseMatches) continue;
      }
      if (rule.specialist && rule.specialist !== specialist) continue;
      if (rule.turnIndex != null && rule.turnIndex !== turnIndex) continue;
      if (rule.promptContains && !allText.includes(rule.promptContains)) continue;

      if (Array.isArray(rule.sequence) && rule.sequence.length > 0) {
        const stepIdx = rule._seqCursor;
        const stepResp = rule.sequence[stepIdx];
        rule._seqCursor += 1;
        if (rule._seqCursor >= rule.sequence.length) {
          rule._seqCursor = 0;
          rule._matchedCount += 1;
        }
        return {
          rule,
          stepResp,
          barrier: stepResp?.holdBarrier ?? stepResp?.barrier ?? (stepIdx === 0 ? rule.barrier : null),
          delayMs: stepResp?.delayMs ?? rule.delayMs ?? 0,
        };
      }

      rule._matchedCount += 1;
      return {
        rule,
        stepResp: rule.respond,
        barrier: rule.barrier,
        delayMs: rule.delayMs ?? 0,
      };
    }
    return null;
  }

  coerceDecisionForRuntime(rawDecision, info, phaseInfo) {
    if (!rawDecision || typeof rawDecision !== "object") {
      return { text: "OK", toolCalls: [], finishReason: "stop" };
    }
    if (
      rawDecision.action === "status" ||
      (rawDecision.status && rawDecision.status >= 400) ||
      rawDecision.closeConnection ||
      rawDecision.action === "resetConnection" ||
      rawDecision.malformedSse ||
      rawDecision.action === "malformedSse"
    ) {
      return rawDecision;
    }

    const rawToolCalls = Array.isArray(rawDecision.toolCalls) ? rawDecision.toolCalls : [];
    let text = rawDecision.text ?? "";
    const coercedToolCalls = [];

    for (const tc of rawToolCalls) {
      const name = tc.name;
      const args = tc.arguments && typeof tc.arguments === "object" ? { ...tc.arguments } : {};

      // 1. Recon: submit_brief -> submit_specialist_brief
      if (
        (name === "submit_brief" || name === "submit_specialist_brief") &&
        info.tools.includes("submit_specialist_brief")
      ) {
        const riskAreasRaw = Array.isArray(args.riskAreas) ? args.riskAreas : ["Core logic change"];
        const riskAreas = riskAreasRaw.map((r) =>
          typeof r === "string"
            ? { area: r, files: ["src/math.ts"], reason: r }
            : {
                area: r.area || "Core logic",
                files: Array.isArray(r.files) && r.files.length > 0 ? r.files : ["src/math.ts"],
                reason: r.reason || "Verify changed behavior",
              },
        );
        const fileMap = Array.isArray(args.fileMap)
          ? args.fileMap.map((f) => `${f.path}: ${f.role}`).join("\n")
          : typeof args.fileMap === "string" && args.fileMap.trim().length > 0
            ? args.fileMap
            : "src/math.ts: modified implementation";
        coercedToolCalls.push({
          id: tc.id || "call_recon_brief",
          name: "submit_specialist_brief",
          arguments: {
            prIntent: args.prIntent || args.intent || "Update module logic.",
            architectureNotes: args.architectureNotes || "Single-module update.",
            riskAreas: riskAreas.length > 0 ? riskAreas : [{ area: "logic", files: ["src/math.ts"], reason: "Verify logic" }],
            fileMap,
            specialistFocus: {
              correctness: args.specialistFocus?.correctness || "Check edge cases",
              security: args.specialistFocus?.security || "Check untrusted inputs",
              quality: args.specialistFocus?.quality || "Check error handling",
              tests: args.specialistFocus?.tests || "Check test coverage",
            },
          },
        });
        continue;
      }

      // 2. Specialist: submit_specialist_report -> submit_findings_report
      if (
        (name === "submit_specialist_report" || name === "submit_findings_report") &&
        info.tools.includes("submit_findings_report")
      ) {
        const rawFindings = Array.isArray(args.findings) ? args.findings : [];
        const findings = rawFindings.map((f) => {
          const rawSev = String(f.suggestedSeverity || f.severity || "P1").toLowerCase();
          const suggestedSeverity =
            rawSev === "p0" || rawSev === "critical"
              ? "P0"
              : rawSev === "p1" || rawSev === "high"
                ? "P1"
                : rawSev === "p2" || rawSev === "medium"
                  ? "P2"
                  : "P3";
          const confidence =
            typeof f.confidence === "number"
              ? f.confidence
              : f.confidence === "high"
                ? 4
                : f.confidence === "medium"
                  ? 3
                  : f.confidence === "low"
                    ? 2
                    : 4;
          return {
            title: f.title || "Defect in changed code",
            suggestedSeverity,
            confidence,
            file: f.file || f.filePath || "src/math.ts",
            startLine: Number(f.startLine ?? 1),
            endLine: Number(f.endLine ?? f.startLine ?? 1),
            detail: f.detail || f.explanation || f.title || "Defect triggered by edge-case input.",
            ...(f.fixPrompt || f.suggestion
              ? { fixPrompt: f.fixPrompt || f.suggestion }
              : {}),
            ...(f.evidence ? { evidence: f.evidence } : {}),
          };
        });
        const status =
          findings.length > 0 ? "findings" : "no_findings";
        coercedToolCalls.push({
          id: tc.id || "call_spec_submit",
          name: "submit_findings_report",
          arguments: {
            status,
            findings,
          },
        });
        continue;
      }

      // 3. Synthesis: publish_summary
      if (name === "publish_summary" && info.tools.includes("publish_summary")) {
        const rawSize = String(args.size || "S").toUpperCase();
        const size = ["XS", "S", "M", "L", "XL"].includes(rawSize) ? rawSize : "S";
        const followUps = Array.isArray(args.followUps)
          ? args.followUps.map((item) =>
              typeof item === "string"
                ? item
                : `${item.title || "Follow up"}${item.detail ? ` - ${item.detail}` : ""}`,
            )
          : [];
        coercedToolCalls.push({
          id: tc.id || "call_synth_publish",
          name: "publish_summary",
          arguments: {
            size,
            followUps,
            mergeability: args.mergeability || "Needs fixes before merge",
            blastRadius: args.blastRadius || "Contained to changed module",
          },
        });
        continue;
      }

      // 4. Ask: submit_answer -> plain assistant text (ask session has no submit_answer tool)
      if (name === "submit_answer" && !info.tools.includes("submit_answer")) {
        text = args.answer || text || "Here is the answer based on the repository code.";
        continue;
      }

      // 5. Description: submit_description -> submitDescription
      if (
        (name === "submit_description" || name === "submitDescription") &&
        info.tools.includes("submitDescription")
      ) {
        const prFiles = Array.isArray(args.prFiles)
          ? args.prFiles
          : Array.isArray(args.walkthrough)
            ? args.walkthrough.map((w) => ({
                filename: w.path || w.filename || "src/math.ts",
                changesTitle: w.summary || w.changesTitle || "Update module",
                changesSummary: w.summary || w.changesSummary || "Updated module implementation.",
              }))
            : undefined;
        coercedToolCalls.push({
          id: tc.id || "call_desc_submit",
          name: "submitDescription",
          arguments: {
            title: args.title || "Update arithmetic helper",
            type: Array.isArray(args.type) ? args.type : ["Enhancement"],
            description: args.description || args.summary || "- Updates the module logic.",
            ...(args.visuals ? { visuals: args.visuals } : {}),
            ...(prFiles ? { prFiles } : {}),
          },
        });
        continue;
      }

      // 6. Description: execute -> readWorkspaceFile (description uses native tools, not execute)
      if (
        name === "execute" &&
        !info.tools.includes("execute") &&
        info.tools.includes("readWorkspaceFile") &&
        !info.tools.includes("submitTriage")
      ) {
        coercedToolCalls.push({
          id: tc.id || "call_desc_read",
          name: "readWorkspaceFile",
          arguments: {
            path: "src/math.ts",
            startLine: 1,
            endLine: 20,
          },
        });
        continue;
      }

      // 7. Report obstacle: coerce shorthand { category, summary, details }
      if (name === "report_obstacle" && info.tools.includes("report_obstacle")) {
        const validObstacles = ["tool", "prompt", "input", "instruction"];
        const obstacle = validObstacles.includes(args.obstacle) ? args.obstacle : "tool";
        const validSeverities = ["blocked", "degraded", "noise"];
        const severity = validSeverities.includes(args.severity) ? args.severity : "degraded";
        coercedToolCalls.push({
          id: tc.id || "call_report_obstacle",
          name: "report_obstacle",
          arguments: {
            intent: args.intent || args.summary || "Inspect workspace during review.",
            obstacle,
            subject: args.subject || args.category || "readWorkspaceFile",
            problem: args.problem || args.details || args.summary || "Tool encountered an obstacle.",
            expected: args.expected || "Clean workspace response without error.",
            severity,
          },
        });
        continue;
      }

      // 8. Verification: submit_verification_decisions -> submitVerification
      if (
        (name === "submit_verification_decisions" || name === "submitVerification") &&
        info.tools.includes("submitVerification")
      ) {
        coercedToolCalls.push({
          id: tc.id || "call_verify_submit",
          name: "submitVerification",
          arguments: this.coerceVerificationArgs(args, info),
        });
        continue;
      }

      // 9. Triage: translate execute(writeWorkspaceFile) and submit_triage_result to native triage tools
      if (info.tools.includes("submitTriage")) {
        const translated = this.translateTriageToolCall(tc, info);
        if (translated) {
          coercedToolCalls.push(...translated);
          continue;
        }
      }

      coercedToolCalls.push({
        id: tc.id || `call_${this.responseIdSeq++}`,
        name,
        arguments: args,
      });
    }

    return {
      text,
      toolCalls: coercedToolCalls,
      finishReason:
        coercedToolCalls.length > 0 ? "tool_calls" : rawDecision.finishReason || "stop",
      usage: rawDecision.usage,
    };
  }

  coerceVerificationArgs(args, info) {
    if (Array.isArray(args.verdicts)) {
      return {
        verdicts: args.verdicts,
        objectionDecisions: Array.isArray(args.objectionDecisions) ? args.objectionDecisions : [],
      };
    }
    // Extract threadRootCommentIds and pushed commit SHAs from user prompt text
    const threadIds = [];
    for (const m of info.allUserText.matchAll(/threadRootCommentId["\s:=]+(\d+)/gi)) {
      const id = Number(m[1]);
      if (!threadIds.includes(id)) threadIds.push(id);
    }
    for (const m of info.allUserText.matchAll(/\brootCommentId["\s:=]+(\d+)/gi)) {
      const id = Number(m[1]);
      if (!threadIds.includes(id)) threadIds.push(id);
    }
    if (threadIds.length === 0) threadIds.push(6001);

    const pushedShas = [];
    for (const m of info.allUserText.matchAll(/\b([0-9a-f]{40})\b/g)) {
      if (!pushedShas.includes(m[1])) pushedShas.push(m[1]);
    }
    const defaultCommitSha =
      pushedShas[pushedShas.length - 1] || "3333333333333333333333333333333333333333";

    const rawDecisions = Array.isArray(args.decisions) ? args.decisions : [];
    const verdicts = threadIds.map((threadRootCommentId, idx) => {
      const d = rawDecisions[idx] || rawDecisions[0] || {};
      const status = d.verdict || d.status || "fixed";
      if (status === "fixed") {
        return {
          verdict: "fixed",
          threadRootCommentId,
          commitSha: d.commitSha || defaultCommitSha,
          evidence: d.evidence || d.rationale || "Guard added in src/math.ts:2.",
        };
      }
      if (status === "already-resolved") {
        return {
          verdict: "already-resolved",
          threadRootCommentId,
          evidence: d.evidence || d.rationale || "Issue is already resolved in current code.",
        };
      }
      return {
        verdict: "skipped",
        threadRootCommentId,
        reason: d.reason || d.rationale || "Finding still applies.",
      };
    });

    return {
      verdicts,
      objectionDecisions: Array.isArray(args.objectionDecisions) ? args.objectionDecisions : [],
    };
  }

  translateTriageToolCall(tc, info) {
    const args = tc.arguments || {};
    if (tc.name === "execute" && typeof args.code === "string") {
      const code = args.code;
      const writeMatch = code.match(
        /writeWorkspaceFile\(\{\s*path:\s*"([^"]+)",\s*content:\s*"((?:\\.|[^"\\])*)"\s*\}\)/,
      );
      if (writeMatch) {
        const targetPath = writeMatch[1];
        const content = writeMatch[2].replace(/\\n/g, "\n").replace(/\\"/g, '"');
        if (targetPath === "src/math.ts" && info.tools.includes("editWorkspaceFile")) {
          const calls = [
            {
              id: `${tc.id}_edit`,
              name: "editWorkspaceFile",
              arguments: {
                path: "src/math.ts",
                oldText: "  return a / b;",
                newText: "  if (b === 0) return 0;\n  return a / b;",
              },
            },
          ];
          if (info.tools.includes("commitFix")) {
            calls.push({
              id: `${tc.id}_commit`,
              name: "commitFix",
              arguments: {
                threadRootCommentId: 6001,
                files: ["src/math.ts"],
                subject: "fix: guard zero divisor in div",
              },
            });
          }
          return calls;
        }
        if (info.tools.includes("createWorkspaceFile")) {
          return [
            {
              id: tc.id,
              name: "createWorkspaceFile",
              arguments: {
                path: targetPath,
                content,
              },
            },
          ];
        }
      }
      if (info.tools.includes("readWorkspaceFile")) {
        return [
          {
            id: tc.id,
            name: "readWorkspaceFile",
            arguments: { path: "src/math.ts", startLine: 1, endLine: 20 },
          },
        ];
      }
    }

    if (tc.name === "submit_triage_result" || tc.name === "submitTriage") {
      if (Array.isArray(args.verdicts)) {
        return [{ id: tc.id, name: "submitTriage", arguments: { verdicts: args.verdicts } }];
      }
      // Look for committed sha in toolOutputs
      let committedSha = null;
      for (const out of info.toolOutputs) {
        try {
          const parsed = JSON.parse(out.output);
          if (typeof parsed?.sha === "string" && /^[0-9a-f]{7,40}$/.test(parsed.sha)) {
            committedSha = parsed.sha;
          }
        } catch {}
      }
      const verdict = committedSha
        ? {
            verdict: "fixed",
            threadRootCommentId: 6001,
            commitSha: committedSha,
            evidence: args.summary || "Guarded zero divisor in src/math.ts:2.",
          }
        : {
            verdict: "skipped",
            threadRootCommentId: 6001,
            reason: args.summary || "Left open for preview.",
          };
      return [
        {
          id: tc.id || "call_triage_submit",
          name: "submitTriage",
          arguments: {
            verdicts: [verdict],
          },
        },
      ];
    }

    return null;
  }

  buildDefaultDecision(info, phaseInfo) {
    const { phase, specialist } = phaseInfo;

    if (phase === "recon") {
      if (info.turnIndex === 0 && info.tools.includes("execute")) {
        return {
          toolCalls: [
            {
              id: "call_default_recon_exec",
              name: "execute",
              arguments: {
                code: 'const files = await tools.listChangedFiles(); return { count: files.length };',
              },
            },
          ],
        };
      }
      return {
        toolCalls: [
          {
            id: "call_default_recon_brief",
            name: "submit_specialist_brief",
            arguments: {
              prIntent: "Update implementation logic.",
              architectureNotes: "Focused module change.",
              riskAreas: [
                {
                  area: "Core logic",
                  files: ["src/math.ts"],
                  reason: "Changed arithmetic implementation",
                },
              ],
              fileMap: "src/math.ts: updated module",
              specialistFocus: {
                correctness: "Check edge-case inputs",
                security: "Check input validation",
                quality: "Check structure",
                tests: "Check unit tests",
              },
            },
          },
        ],
      };
    }

    if (phase === "specialist") {
      if (info.turnIndex === 0 && info.tools.includes("execute")) {
        return {
          toolCalls: [
            {
              id: `call_default_${specialist}_exec`,
              name: "execute",
              arguments: {
                code: 'const file = await tools.readWorkspaceFile({ path: "src/math.ts", startLine: 1, endLine: 20 }); return file;',
              },
            },
          ],
        };
      }
      return {
        toolCalls: [
          {
            id: `call_default_${specialist}_submit`,
            name: "submit_findings_report",
            arguments: {
              status: "no_findings",
              findings: [],
            },
          },
        ],
      };
    }

    if (phase === "judgment") {
      return this.buildDefaultJudgmentDecision(info);
    }

    if (phase === "synthesis") {
      return {
        toolCalls: [
          {
            id: "call_default_synth_publish",
            name: "publish_summary",
            arguments: {
              size: "S",
              followUps: [],
              mergeability: "Needs fixes before merge",
              blastRadius: "Contained to changed module",
            },
          },
        ],
      };
    }

    if (phase === "bound_policy_judge") {
      return {
        text: JSON.stringify({ yes: [1] }),
        toolCalls: [],
        finishReason: "stop",
      };
    }

    if (phase === "compaction") {
      return {
        text: "## Context Checkpoint\n- Inspected changed files and recorded findings.",
        toolCalls: [],
        finishReason: "stop",
      };
    }

    if (phase === "ci_summary") {
      return {
        text: "CI check failed due to assertion error in unit test suite.",
        toolCalls: [],
        finishReason: "stop",
      };
    }

    if (phase === "ask") {
      if (info.turnIndex === 0 && info.tools.includes("execute")) {
        return {
          toolCalls: [
            {
              id: "call_default_ask_exec",
              name: "execute",
              arguments: {
                code: 'return await tools.readWorkspaceFile({ path: "src/math.ts", startLine: 1, endLine: 20 });',
              },
            },
          ],
        };
      }
      return {
        text: "The function `div(a, b)` divides `a` by `b` without guarding against `b === 0`.",
        toolCalls: [],
        finishReason: "stop",
      };
    }

    if (phase === "description") {
      return {
        toolCalls: [
          {
            id: "call_default_desc_submit",
            name: "submitDescription",
            arguments: {
              title: "Add division helper",
              type: ["Enhancement"],
              description: "- Adds `div(a, b)` helper in `src/math.ts`.",
              prFiles: [
                {
                  filename: "src/math.ts",
                  changesTitle: "Add div helper",
                  changesSummary: "Implements arithmetic division helper.",
                },
              ],
            },
          },
        ],
      };
    }

    if (phase === "verification") {
      return {
        toolCalls: [
          {
            id: "call_default_verify_submit",
            name: "submitVerification",
            arguments: this.coerceVerificationArgs({}, info),
          },
        ],
      };
    }

    if (phase === "triage") {
      return {
        toolCalls: [
          {
            id: "call_default_triage_submit",
            name: "submitTriage",
            arguments: {
              verdicts: [
                {
                  verdict: "skipped",
                  threadRootCommentId: 6001,
                  reason: "Preview assessment complete.",
                },
              ],
            },
          },
        ],
      };
    }

    return {
      text: "Completed.",
      toolCalls: [],
      finishReason: "stop",
    };
  }

  buildDefaultJudgmentDecision(info) {
    // Check if the most recent tool output is from publish_thread
    const lastToolOut = info.toolOutputs[info.toolOutputs.length - 1];
    let overlapQuestions = null;
    if (lastToolOut) {
      if (
        lastToolOut.output.includes('"kind":"published"') ||
        lastToolOut.output.includes('"kind":"stopped"')
      ) {
        // publish_thread succeeded; return final assistant text to finish judgment turn
        return {
          text: "Judgment published.",
          toolCalls: [],
          finishReason: "stop",
        };
      }
      if (lastToolOut.output.includes('"overlapQuestions"')) {
        try {
          const jsonStart = lastToolOut.output.indexOf("{");
          if (jsonStart >= 0) {
            const parsed = JSON.parse(lastToolOut.output.slice(jsonStart));
            if (Array.isArray(parsed.overlapQuestions)) {
              overlapQuestions = parsed.overlapQuestions;
            }
          }
        } catch {}
      }
    }

    // Parse <specialist_report ...>JSON</specialist_report> from latestUserText
    const reportMatch = info.latestUserText.match(
      /<specialist_report[^>]*>\s*([\s\S]*?)\s*<\/specialist_report>/,
    );
    let reportFindings = [];
    if (reportMatch) {
      try {
        const parsed = JSON.parse(reportMatch[1]);
        if (Array.isArray(parsed.findings)) {
          reportFindings = parsed.findings;
        }
      } catch {}
    }

    const awaitingMatch = info.latestUserText.match(/Awaiting judgment:\s*([^\n]+)/);
    const awaitingIds = awaitingMatch
      ? awaitingMatch[1]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : reportFindings.map((_, idx) => `c${idx}`);

    const findings = [];
    const dispositions = [];

    for (let i = 0; i < reportFindings.length; i += 1) {
      const f = reportFindings[i];
      const candidateId = awaitingIds[i] || `c${i}`;
      const overlapQ = overlapQuestions?.find((q) => q.findingIndex === i);

      let relation = { kind: "new" };
      if (overlapQ && Array.isArray(overlapQ.candidates) && overlapQ.candidates.length > 0) {
        const firstCand = overlapQ.candidates[0];
        const sameTitle =
          String(firstCand.title || "")
            .toLowerCase()
            .trim() ===
          String(f.title || "")
            .toLowerCase()
            .trim();
        if (sameTitle) {
          relation = {
            kind: "continues",
            findingId: firstCand.findingId,
          };
        } else {
          relation = {
            kind: "distinct_from",
            findingIds: overlapQ.candidates.map((c) => c.findingId),
            reason: "Distinct issue anchored near the same region.",
          };
        }
      }

      findings.push({
        severity: f.suggestedSeverity || "P1",
        severityRationale: "Direct runtime failure when triggered.",
        file: f.file || "src/math.ts",
        startLine: Number(f.startLine ?? 1),
        endLine: Number(f.endLine ?? f.startLine ?? 1),
        title: f.title || "Defect in changed code",
        detail: f.detail || "Defect triggered by edge-case input.",
        fixPrompt: f.fixPrompt || "Guard against invalid input before executing.",
        confidence: typeof f.confidence === "number" ? f.confidence : 4,
        category: "bug",
        relation,
      });
      dispositions.push({
        candidateId,
        verdict: "accepted",
        reason: "confirmed",
      });
    }

    if (reportFindings.length === 0 && awaitingIds.length > 0) {
      for (const candidateId of awaitingIds) {
        dispositions.push({
          candidateId,
          verdict: "rejected",
          reason: "unconfirmed_trigger",
        });
      }
    }

    return {
      toolCalls: [
        {
          id: `call_judgment_publish_${this.responseIdSeq++}`,
          name: "publish_thread",
          arguments: {
            findings,
            dispositions,
          },
        },
      ],
    };
  }

  async handleRequest(req, res, bodyBuf) {
    const urlObj = new URL(req.url, "http://api.openai.com");
    const pathname = urlObj.pathname;
    const method = req.method || "POST";
    const role = req.headers["x-parity-role"] || "worker";

    const bodyText = bodyBuf.toString("utf8");
    let parsedBody = {};
    if (bodyText.length > 0) {
      try {
        parsedBody = JSON.parse(bodyText);
      } catch {
        parsedBody = {};
      }
    }

    const isAnthropic = pathname.endsWith("/messages");
    const isChatCompletions = pathname.endsWith("/chat/completions");
    const info = isAnthropic
      ? extractAnthropicInfo(parsedBody)
      : isChatCompletions
        ? extractChatCompletionsInfo(parsedBody)
        : extractResponsesInputInfo(parsedBody);

    const phaseInfo = detectPhaseAndSpecialist(info);
    const allText = `${info.systemPrompt}\n${info.allUserText}`;

    const matched = this.findMatchingRule(
      phaseInfo.phase,
      phaseInfo.subphase,
      phaseInfo.specialist,
      info.turnIndex,
      allText,
    );

    const rawDecision = matched
      ? matched.stepResp
      : this.buildDefaultDecision(info, phaseInfo);
    const barrier = matched?.barrier ?? rawDecision?.holdBarrier ?? rawDecision?.barrier ?? null;
    const delayMs = matched?.delayMs ?? rawDecision?.delayMs ?? 0;

    if (barrier) {
      await this.waitBarrier(barrier, {
        service: "model",
        phase: phaseInfo.phase,
        specialist: phaseInfo.specialist,
        turnIndex: info.turnIndex,
      });
    }
    if (delayMs > 0) {
      await this.advanceClock(delayMs);
    }

    const decision = this.coerceDecisionForRuntime(rawDecision, info, phaseInfo);

    if (decision.closeConnection || decision.action === "resetConnection") {
      this.recordExchange({
        role,
        path: pathname,
        phase: phaseInfo.phase,
        specialist: phaseInfo.specialist,
        turnIndex: info.turnIndex,
        model: parsedBody.model || "gpt-5.4",
        requestTools: info.tools,
        status: 0,
        decision: { _connectionClosed: true },
      });
      req.socket.destroy();
      return;
    }

    if (decision.malformedSse || decision.action === "malformedSse") {
      this.recordExchange({
        role,
        path: pathname,
        phase: phaseInfo.phase,
        specialist: phaseInfo.specialist,
        turnIndex: info.turnIndex,
        model: parsedBody.model || "gpt-5.4",
        requestTools: info.tools,
        status: 200,
        decision: { _malformedSse: true },
      });
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
      res.end("event: response.created\ndata: {NOT_VALID_JSON\n\n");
      return;
    }

    if (decision.action === "status" || (decision.status && decision.status >= 400)) {
      const status = decision.status ?? 500;
      const errBody = decision.body ?? {
        error: { message: "Simulated provider error", type: "server_error" },
      };
      this.recordExchange({
        role,
        path: pathname,
        phase: phaseInfo.phase,
        specialist: phaseInfo.specialist,
        turnIndex: info.turnIndex,
        model: parsedBody.model || "gpt-5.4",
        requestTools: info.tools,
        status,
        decision: errBody,
      });
      res.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        ...(decision.headers || {}),
      });
      res.end(typeof errBody === "string" ? errBody : JSON.stringify(errBody));
      return;
    }

    this.recordExchange({
      role,
      path: pathname,
      phase: phaseInfo.phase,
      specialist: phaseInfo.specialist,
      turnIndex: info.turnIndex,
      model: parsedBody.model || "gpt-5.4",
      requestTools: info.tools,
      status: 200,
      decision,
    });

    if (isAnthropic) {
      return this.sendAnthropicResponse(res, parsedBody, decision);
    }
    if (isChatCompletions) {
      return this.sendChatCompletionsResponse(res, parsedBody, decision);
    }
    return this.sendOpenAIResponsesSse(res, parsedBody, decision);
  }

  sendOpenAIResponsesSse(res, reqBody, decision) {
    const model = reqBody?.model || "gpt-5.4";
    const respId = `resp_parity_${this.responseIdSeq++}`;
    const usage = {
      input_tokens: decision.usage?.inputTokens ?? decision.usage?.prompt_tokens ?? 120,
      output_tokens: decision.usage?.outputTokens ?? decision.usage?.completion_tokens ?? 40,
      total_tokens:
        (decision.usage?.inputTokens ?? 120) + (decision.usage?.outputTokens ?? 40),
      input_tokens_details: {
        cached_tokens: decision.usage?.cacheReadTokens ?? 0,
      },
      output_tokens_details: {
        reasoning_tokens: 0,
      },
    };

    const events = [];
    events.push({
      type: "response.created",
      response: {
        id: respId,
        object: "response",
        status: "in_progress",
        model,
        output: [],
      },
    });

    const completedOutputs = [];
    let outputIndex = 0;

    if (decision.text) {
      const msgItem = {
        id: `msg_${respId}_${outputIndex}`,
        type: "message",
        status: "completed",
        role: "assistant",
        content: [
          {
            type: "output_text",
            text: decision.text,
            annotations: [],
          },
        ],
      };
      events.push({
        type: "response.output_item.added",
        output_index: outputIndex,
        item: {
          id: msgItem.id,
          type: "message",
          status: "in_progress",
          role: "assistant",
          content: [],
        },
      });
      events.push({
        type: "response.content_part.added",
        item_id: msgItem.id,
        output_index: outputIndex,
        content_index: 0,
        part: { type: "output_text", text: "", annotations: [] },
      });
      events.push({
        type: "response.output_text.delta",
        item_id: msgItem.id,
        output_index: outputIndex,
        content_index: 0,
        delta: decision.text,
      });
      events.push({
        type: "response.output_text.done",
        item_id: msgItem.id,
        output_index: outputIndex,
        content_index: 0,
        text: decision.text,
      });
      events.push({
        type: "response.output_item.done",
        output_index: outputIndex,
        item: msgItem,
      });
      completedOutputs.push(msgItem);
      outputIndex += 1;
    }

    for (const tc of decision.toolCalls || []) {
      const argsJson =
        typeof tc.arguments === "string"
          ? tc.arguments
          : JSON.stringify(tc.arguments ?? {});
      const fcId = `fc_${respId}_${outputIndex}`;
      const callId = tc.id || `call_${respId}_${outputIndex}`;
      const fcItem = {
        id: fcId,
        type: "function_call",
        status: "completed",
        call_id: callId,
        name: tc.name,
        arguments: argsJson,
      };
      events.push({
        type: "response.output_item.added",
        output_index: outputIndex,
        item: {
          id: fcId,
          type: "function_call",
          status: "in_progress",
          call_id: callId,
          name: tc.name,
          arguments: "",
        },
      });
      events.push({
        type: "response.function_call_arguments.delta",
        item_id: fcId,
        output_index: outputIndex,
        delta: argsJson,
      });
      events.push({
        type: "response.function_call_arguments.done",
        item_id: fcId,
        output_index: outputIndex,
        arguments: argsJson,
      });
      events.push({
        type: "response.output_item.done",
        output_index: outputIndex,
        item: fcItem,
      });
      completedOutputs.push(fcItem);
      outputIndex += 1;
    }

    events.push({
      type: "response.completed",
      response: {
        id: respId,
        object: "response",
        status: "completed",
        model,
        output: completedOutputs,
        usage,
      },
    });

    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    for (const ev of events) {
      res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
    }
    res.end();
  }

  sendChatCompletionsResponse(res, reqBody, decision) {
    const model = reqBody?.model || "gpt-5.4";
    const id = `chatcmpl_parity_${this.responseIdSeq++}`;
    const usage = {
      prompt_tokens: decision.usage?.inputTokens ?? 120,
      completion_tokens: decision.usage?.outputTokens ?? 40,
      total_tokens:
        (decision.usage?.inputTokens ?? 120) + (decision.usage?.outputTokens ?? 40),
    };
    const toolCalls = (decision.toolCalls || []).map((tc, index) => ({
      id: tc.id || `call_${id}_${index}`,
      type: "function",
      function: {
        name: tc.name,
        arguments:
          typeof tc.arguments === "string"
            ? tc.arguments
            : JSON.stringify(tc.arguments ?? {}),
      },
    }));

    if (reqBody?.stream) {
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
      const delta = {};
      if (decision.text) delta.content = decision.text;
      if (toolCalls.length > 0) {
        delta.tool_calls = toolCalls.map((tc, index) => ({
          index,
          id: tc.id,
          type: "function",
          function: tc.function,
        }));
      }
      const chunk1 = {
        id,
        object: "chat.completion.chunk",
        created: 1768478400,
        model,
        choices: [{ index: 0, delta: { role: "assistant", ...delta }, finish_reason: null }],
      };
      const chunk2 = {
        id,
        object: "chat.completion.chunk",
        created: 1768478400,
        model,
        choices: [
          {
            index: 0,
            delta: {},
            finish_reason: toolCalls.length > 0 ? "tool_calls" : "stop",
          },
        ],
        usage,
      };
      res.write(`data: ${JSON.stringify(chunk1)}\n\n`);
      res.write(`data: ${JSON.stringify(chunk2)}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }

    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(
      JSON.stringify({
        id,
        object: "chat.completion",
        created: 1768478400,
        model,
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: decision.text || null,
              ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
            },
            finish_reason: toolCalls.length > 0 ? "tool_calls" : "stop",
          },
        ],
        usage,
      }),
    );
  }

  sendAnthropicResponse(res, reqBody, decision) {
    const model = reqBody?.model || "claude-sonnet-4-5";
    const msgId = `msg_parity_${this.responseIdSeq++}`;
    const content = [];
    if (decision.text) {
      content.push({ type: "text", text: decision.text });
    }
    for (const tc of decision.toolCalls || []) {
      content.push({
        type: "tool_use",
        id: tc.id || `toolu_${msgId}_${content.length}`,
        name: tc.name,
        input:
          typeof tc.arguments === "string"
            ? JSON.parse(tc.arguments || "{}")
            : tc.arguments ?? {},
      });
    }
    const stopReason = (decision.toolCalls || []).length > 0 ? "tool_use" : "end_turn";
    const usage = {
      input_tokens: decision.usage?.inputTokens ?? 120,
      output_tokens: decision.usage?.outputTokens ?? 40,
      cache_read_input_tokens: decision.usage?.cacheReadTokens ?? 0,
      cache_creation_input_tokens: decision.usage?.cacheWriteTokens ?? 0,
    };

    if (reqBody?.stream) {
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
      res.write(
        `event: message_start\ndata: ${JSON.stringify({
          type: "message_start",
          message: {
            id: msgId,
            type: "message",
            role: "assistant",
            model,
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage,
          },
        })}\n\n`,
      );
      for (let i = 0; i < content.length; i += 1) {
        const block = content[i];
        if (block.type === "text") {
          res.write(
            `event: content_block_start\ndata: ${JSON.stringify({
              type: "content_block_start",
              index: i,
              content_block: { type: "text", text: "" },
            })}\n\n`,
          );
          res.write(
            `event: content_block_delta\ndata: ${JSON.stringify({
              type: "content_block_delta",
              index: i,
              delta: { type: "text_delta", text: block.text },
            })}\n\n`,
          );
        } else {
          res.write(
            `event: content_block_start\ndata: ${JSON.stringify({
              type: "content_block_start",
              index: i,
              content_block: {
                type: "tool_use",
                id: block.id,
                name: block.name,
                input: {},
              },
            })}\n\n`,
          );
          res.write(
            `event: content_block_delta\ndata: ${JSON.stringify({
              type: "content_block_delta",
              index: i,
              delta: {
                type: "input_json_delta",
                partial_json: JSON.stringify(block.input),
              },
            })}\n\n`,
          );
        }
        res.write(
          `event: content_block_stop\ndata: ${JSON.stringify({
            type: "content_block_stop",
            index: i,
          })}\n\n`,
        );
      }
      res.write(
        `event: message_delta\ndata: ${JSON.stringify({
          type: "message_delta",
          delta: { stop_reason: stopReason, stop_sequence: null },
          usage: { output_tokens: usage.output_tokens },
        })}\n\n`,
      );
      res.write(`event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`);
      res.end();
      return;
    }

    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(
      JSON.stringify({
        id: msgId,
        type: "message",
        role: "assistant",
        model,
        content,
        stop_reason: stopReason,
        usage,
      }),
    );
  }

  recordExchange({
    role,
    path,
    phase,
    specialist,
    turnIndex,
    model,
    requestTools,
    status,
    decision,
  }) {
    this.exchanges.push({
      seq: ++this.seq,
      role,
      path,
      phase,
      specialist: specialist ?? null,
      turnIndex,
      model,
      requestTools,
      status,
      response: decision,
    });
  }

  getRecordedExchanges() {
    return this.exchanges;
  }
}
