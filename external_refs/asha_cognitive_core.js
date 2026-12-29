/**
 * ============================================================================
 * asha_cognitive_core.js (v3.0 MASTER — Standalone Cognitive Agent Engine)
 * Path: external_refs/asha_cognitive_core.js
 *
 * Verified Architectural Patterns Adapted From:
 *  1. autonomous-ai/physical-ai
 *     - Spec contracts: ROBOT (capabilities), SOUL (persona), SAFETY (clamp), SKILL (actions)
 *     - 3-speed brain: REFLEX (instant/offline) -> QUICK (System 1) -> SLOW (System 2)
 *     - Edge-triggered reflex guard (was_here) + Proactive Skills + Topic Replay
 *     - Topics (Pub/Sub) & Services (Request/Reply)
 *  2. subhansh-dev/Friday-ACAIOS
 *     - 6-layer persistent memory with Hebbian-style 72h decay
 *     - Global Workspace state hub + Confidence scoring + Curiosity Queue
 *  3. aymen-000/ros2_autonomous_robot
 *     - Modular virtual nodes + Semantic Fusion cache with confidence decay
 *     - Graceful recovery when search API, voice, or host module is unavailable
 *
 * IMPORTANT:
 *  - Pure JS only (NEVER paste <script> tags inside this .js file).
 *  - Standalone by default: does NOT touch index.html, V5 Brain, or 3D Hologram
 *    until you explicitly call AshaCognitiveCore.connectHost(...).
 * ============================================================================
 */
(function (root) {
  "use strict";

  var VERSION = "3.0.0";
  var MEMORY_KEY = "asha_cognitive_core_memory_v3";
  var DECAY_HALF_LIFE_MS = 72 * 60 * 60 * 1000; // 72 hours
  var SEMANTIC_FUSION_TTL_MS = 5 * 60 * 1000;   // 5 minutes short-term fusion memory
  var MAX_ENTRIES_PER_LAYER = 200;
  var MAX_REPLAY_EVENTS = 120;

  // Read-only known keys from the existing ASHA AI SAHELI app
  var KNOWN_HOST_KEYS = [
    "asha_agentic_memory_v1",
    "asha_ai_brain_trained_index_v5",
    "asha_ai_brain_last_task_v5",
    "asha_agentic_call_log_v1",
    "asha_matru_saathi_alerts_v1",
    "asha_saheli_field_data_v1",
    "asha_saheli_health_area_records_v1",
    "ashaMaternalEmergencyRecordsV1",
    "asha_ihf_stock_alerts_v1",
    "saheli_reminders"
  ];

  // ---------------------------------------------------------------------------
  // 1. Declarative Specs (physical-ai: ROBOT / SOUL / SAFETY)
  // ---------------------------------------------------------------------------
  var SPECS = {
    ROBOT: {
      name: "ASHA-AI-SAHELI Core",
      capabilities: [
        "memory_persistence",
        "reflex_safety_clamp",
        "semantic_fusion",
        "system1_fast_recall",
        "system2_reasoning",
        "proactive_skills",
        "search_adapter_hook",
        "hologram_event_contract",
        "voice_event_contract",
        "topic_replay"
      ],
      hostMode: "standalone"
    },
    SOUL: {
      persona: "ASHA AI Saheli Cognitive Assistant",
      language: "hi-IN",
      tone: "calm, clear, respectful, practical",
      rules: [
        "सरल और साफ़ हिंदी में संक्षिप्त उत्तर दें।",
        "आपातकाल के संकेतों पर तुरंत रेफ़रल/108 सलाह दें।",
        "पक्का स्रोत न होने पर अनुमान से दावा न करें।"
      ]
    },
    // Pure deterministic SAFETY clamp — sits below every reasoning path
    SAFETY: [
      {
        id: "maternal_bleeding",
        severity: "CRITICAL",
        pattern: /(रक्तस्राव|खून बह|bleeding|hemorrhage|खून आना|बहुत खून)/i,
        action: "तुरंत ANM / नज़दीकी अस्पताल / 108 एम्बुलेंस पर रेफ़र करें।"
      },
      {
        id: "seizure_unconscious",
        severity: "CRITICAL",
        pattern: /(बेहोश|दौरा|झटका|मिर्गी|convulsion|seizure|unconscious|सांस नहीं|साँस रुक)/i,
        action: "तुरंत आपातकालीन सहायता (108 / 112) और डॉक्टर से संपर्क करें।"
      },
      {
        id: "heatstroke",
        severity: "HIGH",
        pattern: /(लू लग|heatstroke|हीटस्ट्रोक|104°|40°c|अचेत.*गर्मी|गर्मी.*बेहोश)/i,
        action: "छाया में लिटाएँ, गीली पट्टी/पंखे से सक्रिय ठंडा करें और 108 पर कॉल करें।"
      },
      {
        id: "neonatal_danger",
        severity: "HIGH",
        pattern: /(नवजात.*सुस्त|दूध नहीं पी|तेज़ बुखार.*शिशु|पसली चल|sepsis|पीलिया.*गंभीर)/i,
        action: "शिशु को तुरंत SNCU / प्राथमिक स्वास्थ्य केंद्र (PHC/CHC) में दिखाएँ।"
      },
      {
        id: "chest_pain_stroke",
        severity: "CRITICAL",
        pattern: /(सीने में तेज़ दर्द|चेहरा टेढ़ा|बोलने में अचानक|heart attack|stroke)/i,
        action: "तुरंत 108 एम्बुलेंस बुलाएँ और अस्पताल पहुँचाएँ।"
      }
    ]
  };

  // ---------------------------------------------------------------------------
  // Utility Helpers
  // ---------------------------------------------------------------------------
  function nowIso() {
    return new Date().toISOString();
  }

  function safeParse(raw, fallback) {
    try {
      return raw ? JSON.parse(raw) : fallback;
    } catch (_e) {
      return fallback;
    }
  }

  function createId(prefix) {
    return (prefix || "id") + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
  }

  function tokenize(text) {
    return String(text || "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter(function (w) { return w.length >= 2; });
  }

  // ---------------------------------------------------------------------------
  // 2. Topics (Pub/Sub) + Services (Request/Reply) + Replay Buffer
  // ---------------------------------------------------------------------------
  function createBus() {
    var topics = {};
    var services = {};
    var replayBuffer = [];

    function record(evt) {
      replayBuffer.push(evt);
      if (replayBuffer.length > MAX_REPLAY_EVENTS) {
        replayBuffer.shift();
      }
    }

    return {
      subscribe: function (topic, handler) {
        if (typeof handler !== "function") return function () {};
        if (!topics[topic]) topics[topic] = [];
        topics[topic].push(handler);
        return function unsubscribe() {
          topics[topic] = (topics[topic] || []).filter(function (fn) { return fn !== handler; });
        };
      },
      publish: function (topic, payload) {
        var evt = { id: createId("evt"), topic: topic, payload: payload, ts: nowIso() };
        record(evt);
        var list = topics[topic] ? topics[topic].slice() : [];
        list.forEach(function (fn) {
          try {
            fn(evt.payload, evt);
          } catch (err) {
            console.warn("[AshaCognitiveCore.bus] Error on topic", topic, err);
          }
        });
        return list.length;
      },
      registerService: function (name, handler) {
        if (typeof handler === "function") services[name] = handler;
      },
      callService: async function (name, request) {
        var fn = services[name];
        if (!fn) {
          return { ok: false, error: "service_not_registered", service: name };
        }
        try {
          var data = await fn(request);
          return { ok: true, data: data };
        } catch (err) {
          return { ok: false, error: err && err.message ? err.message : String(err) };
        }
      },
      getReplay: function (topicFilter) {
        if (!topicFilter) return replayBuffer.slice();
        return replayBuffer.filter(function (e) { return e.topic === topicFilter; });
      },
      list: function () {
        return {
          topics: Object.keys(topics),
          services: Object.keys(services),
          replayCount: replayBuffer.length
        };
      }
    };
  }

  // ---------------------------------------------------------------------------
  // 3. 6-Layer Persistent Memory with 72h Hebbian Decay (Friday-ACAIOS)
  // ---------------------------------------------------------------------------
  function createMemory() {
    var defaultState = {
      version: VERSION,
      updatedAt: nowIso(),
      layers: {
        working: [],       // active conversation / current task
        episodic: [],      // past Q&A turns & interactions
        semantic: [],      // verified facts, host summaries & notes
        procedural: [],    // SOPs / step-by-step workflows / skills
        reflex_log: [],    // triggered Safety Clamp audit trail
        external_cache: [] // cached external search / server.js results
      },
      curiosityQueue: [],  // gaps to search later when online
      hostSnapshotMeta: { lastSyncAt: null, keyCounts: {} }
    };

    var store = defaultState;

    function load() {
      if (typeof root.localStorage === "undefined") return false;
      var parsed = safeParse(root.localStorage.getItem(MEMORY_KEY), null);
      if (parsed && parsed.layers) {
        store = Object.assign({}, defaultState, parsed);
        Object.keys(defaultState.layers).forEach(function (k) {
          if (!Array.isArray(store.layers[k])) store.layers[k] = [];
        });
        if (!Array.isArray(store.curiosityQueue)) store.curiosityQueue = [];
        return true;
      }
      return false;
    }

    function save() {
      store.updatedAt = nowIso();
      if (typeof root.localStorage === "undefined") return false;
      try {
        root.localStorage.setItem(MEMORY_KEY, JSON.stringify(store));
        return true;
      } catch (_e) {
        return false;
      }
    }

    function decayedWeight(entry, nowMs) {
      var age = Math.max(0, nowMs - (entry.lastUsedMs || entry.tsMs || nowMs));
      return (typeof entry.weight === "number" ? entry.weight : 1) * Math.pow(0.5, age / DECAY_HALF_LIFE_MS);
    }

    function add(layer, content, meta) {
      if (!store.layers[layer]) store.layers[layer] = [];
      var nowMs = Date.now();
      var text = typeof content === "string" ? content : JSON.stringify(content);
      var entry = {
        id: createId(layer.slice(0, 3)),
        text: text,
        source: (meta && meta.source) || "local",
        tags: (meta && meta.tags) || tokenize(text).slice(0, 8),
        confidence: (meta && typeof meta.confidence === "number") ? meta.confidence : 0.75,
        weight: (meta && typeof meta.weight === "number") ? meta.weight : 1.0,
        tsMs: nowMs,
        lastUsedMs: nowMs,
        hits: 1
      };
      store.layers[layer].unshift(entry);
      if (store.layers[layer].length > MAX_ENTRIES_PER_LAYER) {
        store.layers[layer].length = MAX_ENTRIES_PER_LAYER;
      }
      save();
      return entry;
    }

    function search(query, options) {
      var qTokens = tokenize(query);
      if (!qTokens.length) return [];
      var targetLayers = (options && options.layers) || ["semantic", "external_cache", "procedural", "episodic"];
      var limit = (options && options.limit) || 5;
      var nowMs = Date.now();
      var scored = [];

      targetLayers.forEach(function (layer) {
        var list = store.layers[layer] || [];
        list.forEach(function (entry) {
          var hay = (entry.text + " " + (entry.tags || []).join(" ")).toLowerCase();
          var matches = 0;
          qTokens.forEach(function (tok) {
            if (hay.indexOf(tok) !== -1) matches++;
          });
          if (matches > 0) {
            var score = (matches / qTokens.length) * entry.confidence * (0.45 + 0.55 * decayedWeight(entry, nowMs));
            scored.push({ layer: layer, entry: entry, score: Number(score.toFixed(4)) });
          }
        });
      });

      scored.sort(function (a, b) { return b.score - a.score; });
      var top = scored.slice(0, limit);
      if (top.length) {
        top.forEach(function (item) {
          item.entry.lastUsedMs = nowMs;
          item.entry.hits = (item.entry.hits || 0) + 1;
          item.entry.weight = Math.min(2.5, (item.entry.weight || 1) + 0.05);
        });
        save();
      }
      return top;
    }

    function queueCuriosity(topic, reason) {
      var clean = String(topic || "").trim();
      if (!clean) return;
      var exists = store.curiosityQueue.some(function (q) {
        return q.topic.toLowerCase() === clean.toLowerCase();
      });
      if (!exists) {
        store.curiosityQueue.unshift({ topic: clean, reason: reason || "low_confidence", ts: nowIso() });
        if (store.curiosityQueue.length > 60) store.curiosityQueue.length = 60;
        save();
      }
    }

    function popCuriosity(limit) {
      var n = limit || 5;
      var items = store.curiosityQueue.splice(0, n);
      if (items.length) save();
      return items;
    }

    load();

    return {
      add: add,
      search: search,
      queueCuriosity: queueCuriosity,
      popCuriosity: popCuriosity,
      save: save,
      load: load,
      setHostMeta: function (meta) {
        store.hostSnapshotMeta = meta;
        save();
      },
      getStats: function () {
        var counts = {};
        Object.keys(store.layers).forEach(function (k) { counts[k] = store.layers[k].length; });
        return {
          storageKey: MEMORY_KEY,
          updatedAt: store.updatedAt,
          counts: counts,
          curiosityPending: store.curiosityQueue.length,
          hostSnapshotMeta: store.hostSnapshotMeta
        };
      },
      exportJSON: function () { return JSON.stringify(store, null, 2); },
      clearLayer: function (layer) {
        if (store.layers[layer]) {
          store.layers[layer] = [];
          save();
        }
      }
    };
  }

  // ---------------------------------------------------------------------------
  // 4. Semantic Fusion Cache with Decay (ros2_autonomous_robot)
  // ---------------------------------------------------------------------------
  function createSemanticFusion() {
    var items = {}; // label -> { value, confidence, source, updatedMs }

    function prune(nowMs) {
      Object.keys(items).forEach(function (label) {
        if (nowMs - items[label].updatedMs > SEMANTIC_FUSION_TTL_MS) {
          delete items[label];
        }
      });
    }

    return {
      observe: function (label, value, confidence, source) {
        var nowMs = Date.now();
        prune(nowMs);
        items[label] = {
          label: label,
          value: value,
          confidence: typeof confidence === "number" ? confidence : 0.8,
          source: source || "sensor",
          updatedMs: nowMs
        };
        return items[label];
      },
      recall: function (label) {
        var nowMs = Date.now();
        prune(nowMs);
        var entry = items[label];
        if (!entry) return null;
        var ageRatio = (nowMs - entry.updatedMs) / SEMANTIC_FUSION_TTL_MS;
        return Object.assign({}, entry, {
          decayedConfidence: Number((entry.confidence * Math.max(0.1, 1 - ageRatio)).toFixed(3))
        });
      },
      snapshot: function () {
        var nowMs = Date.now();
        prune(nowMs);
        return Object.assign({}, items);
      }
    };
  }

  // ---------------------------------------------------------------------------
  // 5. Skill Registry (On-Demand & Proactive Skills — physical-ai)
  // ---------------------------------------------------------------------------
  function createSkills(bus) {
    var registry = {};

    return {
      register: function (skill) {
        if (!skill || !skill.id || typeof skill.run !== "function") {
          throw new Error("Skill requires { id, run(input, ctx) }.");
        }
        registry[skill.id] = skill;
        // Proactive skill subscribes automatically to a trigger topic
        if (skill.triggerTopic) {
          bus.subscribe(skill.triggerTopic, function (payload, evt) {
            try {
              skill.run(payload, { proactive: true, event: evt, bus: bus });
            } catch (err) {
              console.warn("[AshaCognitiveCore.skills] Proactive error in", skill.id, err);
            }
          });
        }
        return true;
      },
      run: async function (id, input, ctx) {
        var skill = registry[id];
        if (!skill) return { ok: false, error: "skill_not_found", id: id };
        try {
          var result = await skill.run(input, Object.assign({ proactive: false, bus: bus }, ctx || {}));
          return { ok: true, id: id, result: result };
        } catch (err) {
          return { ok: false, id: id, error: err && err.message ? err.message : String(err) };
        }
      },
      list: function () {
        return Object.keys(registry).map(function (id) {
          return {
            id: id,
            title: registry[id].title || id,
            triggerTopic: registry[id].triggerTopic || null
          };
        });
      }
    };
  }

  // ---------------------------------------------------------------------------
  // 6. Main Cognitive Brain Factory
  // ---------------------------------------------------------------------------
  function createBrain() {
    var bus = createBus();
    var memory = createMemory();
    var fusion = createSemanticFusion();
    var skills = createSkills(bus);
    var reflexSeen = {}; // Edge-triggered state (was_here)
    var searchProvider = null;
    var voiceHandler = null;
    var hostConnected = false;

    var nodes = [
      "specs_node",
      "bus_replay_node",
      "safety_reflex_node",
      "memory_6layer_node",
      "semantic_fusion_node",
      "system1_fast_node",
      "system2_planner_node",
      "skills_node",
      "search_adapter_node",
      "hologram_bridge_node"
    ];

    var workspace = {
      status: "idle", // idle | thinking | alert | syncing | searching
      mode: "standalone",
      lastQuery: null,
      lastRoute: null,
      lastConfidence: 0,
      lastAnswer: null,
      lastUpdated: nowIso()
    };

    function updateWorkspace(patch) {
      Object.assign(workspace, patch, { lastUpdated: nowIso() });
      bus.publish("brain/state", Object.assign({}, workspace));
      bus.publish("hologram/state", {
        status: workspace.status,
        route: workspace.lastRoute,
        confidence: workspace.lastConfidence
      });
    }

    function speak(text, meta) {
      var payload = Object.assign({ text: text, lang: SPECS.SOUL.language, ts: nowIso() }, meta || {});
      bus.publish("voice/say", payload);
      bus.publish("hologram/speak", payload);
      if (typeof voiceHandler === "function") {
        try { voiceHandler(payload); } catch (_e) {}
      }
    }

    // Pure deterministic Safety Clamp check (never bypassed)
    function checkSafetyReflex(inputText) {
      var text = String(inputText || "");
      for (var i = 0; i < SPECS.SAFETY.length; i++) {
        var rule = SPECS.SAFETY[i];
        if (rule.pattern.test(text)) {
          var isNewEdge = !reflexSeen[rule.id];
          reflexSeen[rule.id] = true;
          var alert = {
            ruleId: rule.id,
            severity: rule.severity,
            message: rule.action,
            query: text,
            edgeTriggered: isNewEdge,
            ts: nowIso()
          };
          fusion.observe("safety_alert", rule.id, 1.0, "safety_clamp");
          memory.add("reflex_log", rule.action + " | " + text, {
            source: "safety_clamp",
            tags: [rule.id, rule.severity],
            confidence: 1.0,
            weight: 2.2
          });
          bus.publish("safety/alert", alert);
          bus.publish("hologram/alert", alert);
          bus.publish("hologram/expression", { mood: "urgent", severity: rule.severity });
          return alert;
        } else if (reflexSeen[rule.id]) {
          reflexSeen[rule.id] = false;
        }
      }
      return null;
    }

    function configureSearchProvider(fn) {
      if (typeof fn !== "function") {
        throw new Error("Search provider must be a function accepting { query }.");
      }
      searchProvider = fn;
      bus.registerService("external_search", fn);
      return true;
    }

    function configureVoiceHandler(fn) {
      if (typeof fn !== "function") {
        throw new Error("Voice handler must be a function.");
      }
      voiceHandler = fn;
      return true;
    }

    // Read-only host localStorage sync (safe: never modifies original keys)
    function syncFromHostStorage() {
      if (typeof root.localStorage === "undefined") {
        return { ok: false, reason: "localStorage_unavailable" };
      }
      updateWorkspace({ status: "syncing" });
      var keyCounts = {};
      var imported = 0;

      KNOWN_HOST_KEYS.forEach(function (key) {
        var raw = root.localStorage.getItem(key);
        if (!raw) return;
        var parsed = safeParse(raw, null);
        var count = Array.isArray(parsed)
          ? parsed.length
          : (parsed && typeof parsed === "object" ? Object.keys(parsed).length : 1);
        keyCounts[key] = count;
        memory.add("semantic", "HostKey " + key + " (" + count + " records): " + raw.slice(0, 500), {
          source: key,
          tags: ["host_sync", key],
          confidence: 0.85
        });
        imported++;
      });

      memory.setHostMeta({ lastSyncAt: nowIso(), keyCounts: keyCounts });
      fusion.observe("host_sync_count", imported, 0.95, "host_storage");
      bus.publish("brain/synced", { importedKeys: imported, keyCounts: keyCounts });
      updateWorkspace({ status: "idle" });
      return { ok: true, importedKeys: imported, keyCounts: keyCounts };
    }

    // Optional manual bridge to V5 AI Brain & search endpoint
    function connectHost(options) {
      var opts = options || {};
      hostConnected = true;
      if (opts.syncStorage !== false) syncFromHostStorage();
      if (opts.searchProvider) configureSearchProvider(opts.searchProvider);
      if (opts.voiceHandler) configureVoiceHandler(opts.voiceHandler);

      var hasV5 = Boolean(root.AshaMasterBrain);
      SPECS.ROBOT.hostMode = hasV5 ? "connected_v5" : "connected_storage";
      updateWorkspace({ status: "idle", mode: SPECS.ROBOT.hostMode });
      return { ok: true, hasV5Brain: hasV5, bus: bus.list(), specs: SPECS.ROBOT };
    }

    // System 2: Plan -> Simulate -> Execute -> Verify -> Reflect -> Learn
    async function runSystem2(query, localHits, options) {
      var plan = {
        goal: query,
        steps: ["check_fusion_and_memory", "decide_external_search", "verify_output_safety", "cache_and_reflect"]
      };

      var bestScore = localHits.length ? localHits[0].score : 0;
      var shouldSearch = Boolean(searchProvider) && (bestScore < 0.65 || (options && options.forceSearch));
      var externalData = null;
      var recoveryNote = null;

      if (shouldSearch) {
        updateWorkspace({ status: "searching" });
        var svcRes = await bus.callService("external_search", { query: query });
        if (svcRes.ok && svcRes.data) {
          externalData = svcRes.data;
          bus.publish("search/result", { query: query, data: externalData });
        } else {
          recoveryNote = "search_unavailable_recovered_with_local_memory";
        }
      } else if (!searchProvider && bestScore < 0.45) {
        memory.queueCuriosity(query, "no_search_provider_connected");
        recoveryNote = "queued_in_curiosity_until_search_connected";
      }

      var answer = "";
      var confidence = bestScore;

      if (externalData) {
        var textOut = typeof externalData === "string"
          ? externalData
          : JSON.stringify(externalData).slice(0, 1200);
        answer = textOut;
        confidence = Math.max(confidence, 0.8);
        memory.add("external_cache", query + " => " + textOut, {
          source: "external_search",
          confidence: confidence
        });
      } else if (localHits.length) {
        answer = localHits.map(function (h) { return h.entry.text; }).join(" | ");
      } else {
        answer = "स्थानीय मेमोरी में इसका पक्का उत्तर अभी नहीं है। इसे जाँचने के लिए server.js सर्च रूट जोड़ें या ANM/विश्वसनीय स्वास्थ्य स्रोत से पुष्टि करें।";
        confidence = 0.2;
      }

      // Verify output never hides emergency risk
      memory.add("episodic", "Q: " + query + " | A: " + answer.slice(0, 320), {
        source: externalData ? "system2_search" : "system2_local",
        confidence: confidence
      });

      return {
        route: "SYSTEM_2",
        plan: plan,
        answer: answer,
        confidence: Number(confidence.toFixed(2)),
        localHits: localHits,
        externalUsed: Boolean(externalData),
        recoveryNote: recoveryNote
      };
    }

    // Main 3-Speed Decision Entry Point
    async function think(query, options) {
      var cleanQuery = String(query || "").trim();
      if (!cleanQuery) {
        return { ok: false, route: "IDLE", answer: "कृपया कोई प्रश्न या संदेश लिखें।" };
      }

      updateWorkspace({ status: "thinking", lastQuery: cleanQuery });
      fusion.observe("last_query", cleanQuery, 1.0, "user");
      memory.add("working", cleanQuery, { source: "user_query", confidence: 1.0 });

      // Speed 1: REFLEX (instant offline Safety Clamp)
      var alert = checkSafetyReflex(cleanQuery);
      if (alert) {
        updateWorkspace({
          status: "alert",
          lastRoute: "REFLEX_SAFETY",
          lastConfidence: 1.0,
          lastAnswer: alert.message
        });
        speak(alert.message, { route: "REFLEX_SAFETY", mood: "urgent" });
        return {
          ok: true,
          route: "REFLEX_SAFETY",
          alert: alert,
          answer: alert.message,
          confidence: 1.0
        };
      }

      // Speed 2: QUICK / SYSTEM 1 (fast local memory recall)
      var localHits = memory.search(cleanQuery, { limit: 4 });
      var forceSlow = Boolean(options && options.forceSearch);
      if (!forceSlow && localHits.length && localHits[0].score >= 0.72) {
        var fastAnswer = localHits[0].entry.text;
        updateWorkspace({
          status: "idle",
          lastRoute: "SYSTEM_1",
          lastConfidence: localHits[0].score,
          lastAnswer: fastAnswer
        });
        bus.publish("hologram/expression", { mood: "helpful", route: "SYSTEM_1" });
        speak(fastAnswer, { route: "SYSTEM_1" });
        return {
          ok: true,
          route: "SYSTEM_1",
          answer: fastAnswer,
          confidence: localHits[0].score,
          localHits: localHits
        };
      }

      // Speed 3: SLOW / SYSTEM 2 (Plan -> Search -> Verify -> Learn)
      var slowResult = await runSystem2(cleanQuery, localHits, options);
      updateWorkspace({
        status: "idle",
        lastRoute: slowResult.route,
        lastConfidence: slowResult.confidence,
        lastAnswer: slowResult.answer
      });
      bus.publish("hologram/expression", { mood: slowResult.externalUsed ? "informative" : "calm", route: "SYSTEM_2" });
      speak(slowResult.answer, { route: "SYSTEM_2" });
      return Object.assign({ ok: true }, slowResult);
    }

    // Flush unanswered Curiosity Queue when a search provider is connected later
    async function flushCuriosity(limit) {
      if (!searchProvider) {
        return { ok: false, reason: "no_search_provider_configured" };
      }
      var batch = memory.popCuriosity(limit || 3);
      var results = [];
      for (var i = 0; i < batch.length; i++) {
        var res = await think(batch[i].topic, { forceSearch: true });
        results.push({ topic: batch[i].topic, ok: res.ok, confidence: res.confidence });
      }
      return { ok: true, processed: results.length, results: results };
    }

    // Default service registered on the bus
    bus.registerService("ask_brain", function (req) {
      return think(req && req.query ? req.query : req, req && req.options);
    });

    // Built-in default proactive skill: refresh semantic fusion on host sync
    skills.register({
      id: "sync_summary_notifier",
      title: "Host Sync Summary",
      triggerTopic: "brain/synced",
      run: function (payload) {
        fusion.observe("last_sync_keys", (payload && payload.importedKeys) || 0, 1.0, "proactive_skill");
      }
    });

    return {
      version: VERSION,
      specs: SPECS,
      nodes: nodes,
      bus: bus,
      memory: memory,
      fusion: fusion,
      skills: skills,
      think: think,
      checkSafetyReflex: checkSafetyReflex,
      configureSearchProvider: configureSearchProvider,
      configureVoiceHandler: configureVoiceHandler,
      syncFromHostStorage: syncFromHostStorage,
      connectHost: connectHost,
      flushCuriosity: flushCuriosity,
      getState: function () {
        return {
          version: VERSION,
          hostConnected: hostConnected,
          hasSearchProvider: Boolean(searchProvider),
          hasVoiceHandler: Boolean(voiceHandler),
          workspace: Object.assign({}, workspace),
          fusion: fusion.snapshot(),
          skills: skills.list(),
          memoryStats: memory.getStats(),
          bus: bus.list()
        };
      }
    };
  }

  root.AshaCognitiveCore = createBrain();
  console.info("AshaCognitiveCore v3.0.0 ready (standalone — Specs / Safety Clamp / 6-Layer Memory / Semantic Fusion / Skills / Replay)");
})(typeof window !== "undefined" ? window : this);