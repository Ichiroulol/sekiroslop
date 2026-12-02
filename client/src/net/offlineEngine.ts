import {
  ALL_POWERUP_KINDS,
  ARENA,
  ARENA_MAPS,
  ATTACK_SPECS,
  BOSS_RUSH_TRIALS,
  COMBAT,
  ENEMY_ARCHETYPES,
  FFA_CONFIG,
  FLIGHT,
  PLAYER_ABILITIES,
  PLAYER_SKINS,
  POWER_UPS,
  SPECIAL_MOVES,
  clampToArena,
  forwardFromYaw,
  getWavePlan,
  yawFromDelta,
  type ArenaMapKind,
  type ArenaMapMessage,
  type AttackKind,
  type AttackMessage,
  type BlockMessage,
  type CastAbilityMessage,
  type CastSelectedArtMessage,
  type CombatArtKind,
  type CombatEventPayload,
  type DodgeMessage,
  type EnemyKind,
  type GameMode,
  type MoveMessage,
  type PartyChatMessage,
  type PlayerAbilityKind,
  type PlayerLoadoutMessage,
  type PlayerSkinKind,
  type PowerUpKind,
  type ProjectileKind,
  type RespawnMode,
  type RespawnModeMessage,
  type SpecialMessage,
  type TeamSide,
  type UseItemMessage,
} from "@sekiroslop/shared";
import { EXPERIMENTAL_ARTS, type ExperimentalArtKind } from "../experimental/special-moves";
import type {
  BeltSlotSnapshot,
  EnemySnapshot,
  PickupSnapshot,
  PilumSnapshot,
  PlayerSnapshot,
  RoomWorldSnapshot,
} from "./useColosseumRoom";

export const OFFLINE_SESSION_ID = "offline_player";

export interface OfflineCallbacks {
  onSnapshot: (snapshot: RoomWorldSnapshot) => void;
  onCombatEvent: (ev: CombatEventPayload) => void;
  onExperimentalArt: (ev: {
    art: string;
    attackerId: string;
    attackerName: string;
    x: number;
    y: number;
    z: number;
    yaw: number;
    preview?: boolean;
  }) => void;
  onChat: (msg: PartyChatMessage) => void;
}

interface OfflineEnemy {
  id: string;
  name: string;
  kind: EnemyKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  posture: number;
  maxPosture: number;
  action: string;
  attackKind: string;
  isBlocking: boolean;
  telegraph: string;
  alive: boolean;
  deadAt: number;
  team: TeamSide | "";
  combatArt: string;
  isBot: boolean;
  staggeredUntil: number;
  hurtUntil: number;
  lastPostureHitAt: number;
  windupUntil: number;
  attackEndsAt: number;
  attackCooldownUntil: number;
  nextBlockDecisionAt: number;
  hitApplied: boolean;
  strafeDir: number;
}

interface OfflineProjectile {
  id: string;
  kind: ProjectileKind;
  ownerId: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  hpDamage: number;
  postureDamage: number;
  aoeRadius?: number;
  stunMs?: number;
  homingTargetId?: string;
  expiresAt: number;
}

/**
 * Local 30Hz simulation engine for Play Offline mode.
 * Mirrors @sekiroslop/shared constants, arena colliders, posture/deflect mechanics,
 * waves, boss rush, 3v3 bots, and FFA so the 3D scene runs identically without a server.
 */
export class OfflineArenaEngine {
  private timerId: number | null = null;
  private lastTickAt = 0;

  private arenaMap: ArenaMapKind = "sunlit_colosseum";
  private gameMode: GameMode = "waves";
  private respawnMode: RespawnMode = "infinite";
  private teamFillBots = true;
  private teamMatchActive = false;
  private teamRoundActive = false;
  private teamRound = 0;
  private teamRedScore = 0;
  private teamBlueScore = 0;
  private teamRoundWinner: TeamSide | "draw" | "" = "";
  private teamMatchWinner: TeamSide | "draw" | "" = "";
  private teamIntermissionUntil = 0;

  private wave = 0;
  private waveActive = false;
  private waveTitle = "";
  private totalEnemiesInWave = 0;
  private skeletonsDefeated = 0;
  private bossTrial = 0;
  private bossTrialTitle = "";
  private waveQueue: EnemyKind[] = [];
  private waveMaxConcurrent = 3;
  private waveHpScale = 1.0;
  private nextWaveSpawnAt = 0;

  private ffaWinnerName = "";
  private ffaZoneOwnerId = "";
  private ffaZoneProgress = 0;
  private ffaZoneMs = 0;

  private gateOpen = false;
  private gateOpenUntil = 0;
  private gateCooldownUntil = 0;
  private gateActivations = 0;

  private nextEnemySeq = 1;
  private nextPickupSeq = 1;
  private nextProjSeq = 1;
  private nextPickupSpawnAt = 0;

  // Local player runtime
  private name: string;
  private skin: PlayerSkinKind = "knight";
  private selectedArt: CombatArtKind = "ashina_cross";
  private selectedAbility: PlayerAbilityKind = "fireball";
  private team: TeamSide | "" = "";
  private x = 0;
  private y = 0;
  private z = 10;
  private yaw = Math.PI;
  private vx = 0;
  private vy = 0;
  private vz = 0;
  private grounded = true;
  private jumpGraceUntil = 0;
  private flightOriginX = 0;
  private flightOriginZ = 0;
  private lastMoveAt = 0;
  private moveX = 0;
  private moveZ = 0;
  private jumpPressed = false;
  private jumpHeld = false;
  private lastMoveSeq = 0;
  private isFlying = false;
  private flightFuelMs: number = FLIGHT.MAX_FUEL_MS;
  private flightUsedThisJump = false;

  private hp: number = COMBAT.PLAYER_MAX_HP;
  private maxHp: number = COMBAT.PLAYER_MAX_HP;
  private posture = 0;
  private maxPosture: number = COMBAT.PLAYER_MAX_POSTURE;
  private alive = true;
  private infiniteHealth = false;
  private deadAt = 0;
  private isBlocking = false;
  private blockStartedAt = 0;
  private staggeredUntil = 0;
  private hurtUntil = 0;
  private lastPostureHitAt = 0;
  private dodgeUntil = 0;
  private dodgeRemainingMs = 0;
  private dodgeCooldownUntil = 0;
  private dodgeInvulnUntil = 0;
  private dodgeDirX = 0;
  private dodgeDirZ = -1;

  private activeAttack: { kind: AttackKind; startedAt: number; hitIds: Set<string> } | null = null;
  private lastLightEndedAt = 0;
  private comboStep: 1 | 2 = 1;
  private whirlwindReadyAt = 0;
  private counterReadyUntil = 0;
  private abilityReadyAt = 0;
  private artReadyAt: Partial<Record<ExperimentalArtKind, number>> = {};
  private itemAnimUntil = 0;
  private itemAnimName = "idle";
  private moveAnim = "idle";

  private furyUntil = 0;
  private ironWillUntil = 0;
  private swiftFeetUntil = 0;
  private tonicUntil = 0;
  private belt: [BeltSlotSnapshot, BeltSlotSnapshot, BeltSlotSnapshot] = [
    { kind: "", charges: 0 },
    { kind: "", charges: 0 },
    { kind: "", charges: 0 },
  ];
  private kills = 0;
  private pvpKills = 0;
  private deaths = 0;
  private ffaScore = 0;

  private enemies = new Map<string, OfflineEnemy>();
  private pickups = new Map<string, PickupSnapshot>();
  private projectiles = new Map<string, OfflineProjectile>();

  constructor(
    playerName: string,
    private readonly cb: OfflineCallbacks
  ) {
    this.name = playerName.trim().slice(0, 18) || "Gladiator";
  }

  start(): void {
    const now = Date.now();
    this.lastTickAt = now;
    this.lastMoveAt = now;
    this.spawnPickups(3);
    this.nextPickupSpawnAt = now + COMBAT.PICKUP_RESPAWN_MS;
    this.emitSnapshot(now);
    this.timerId = window.setInterval(() => this.step(), COMBAT.SERVER_TICK_MS);
  }

  stop(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  move(msg: MoveMessage): void {
    if (!this.alive || !msg) return;
    if (!Number.isSafeInteger(msg.sequence) || msg.sequence <= this.lastMoveSeq) return;
    if (!Number.isFinite(msg.moveX) || !Number.isFinite(msg.moveZ) || !Number.isFinite(msg.yaw)) return;
    const now = Date.now();
    const mag = Math.hypot(msg.moveX, msg.moveZ);
    const scale = mag > 1 ? 1 / mag : 1;
    this.moveX = msg.moveX * scale;
    this.moveZ = msg.moveZ * scale;
    if (msg.jumpPressed) this.jumpPressed = true;
    this.jumpHeld = Boolean(msg.jumpHeld);
    this.lastMoveSeq = msg.sequence;
    this.lastMoveAt = now;
    this.yaw = msg.yaw;
    if (now < this.staggeredUntil) {
      this.moveX = 0;
      this.moveZ = 0;
      this.jumpPressed = false;
      this.jumpHeld = false;
      this.isFlying = false;
    }
  }

  attack(msg: AttackMessage): void {
    if (!this.alive || !msg) return;
    const now = Date.now();
    if (now < this.staggeredUntil || now < this.dodgeUntil || now < this.hurtUntil) return;
    if (this.activeAttack) {
      const spec = ATTACK_SPECS[this.activeAttack.kind];
      const elapsed = now - this.activeAttack.startedAt;
      const inLate = elapsed >= spec.windupMs + spec.activeMs + 60;
      if (msg.kind === "light" && this.activeAttack.kind === "light1" && inLate) {
        this.lastLightEndedAt = now;
        this.activeAttack = null;
      } else {
        return;
      }
    }
    if (Number.isFinite(msg.yaw)) this.yaw = msg.yaw;
    this.isBlocking = false;

    let kind: AttackKind;
    if (msg.kind === "punch") {
      kind = "punch";
      this.comboStep = 1;
    } else if (msg.kind === "aerial") {
      kind = "aerial_slam";
    } else if (msg.kind === "heavy") {
      kind = "heavy";
    } else if (now <= this.counterReadyUntil) {
      kind = "counter";
      this.counterReadyUntil = 0;
    } else {
      const chainSecond = now - this.lastLightEndedAt <= COMBAT.COMBO_WINDOW_MS && this.comboStep === 1;
      kind = chainSecond ? "light2" : "light1";
      this.comboStep = kind === "light1" ? 1 : 2;
    }
    this.startAttack(kind, now);
  }

  special(msg: SpecialMessage): void {
    if (!this.alive || !msg || msg.kind !== "whirlwind") return;
    const now = Date.now();
    if (now < this.staggeredUntil || now < this.dodgeUntil || now < this.hurtUntil || this.activeAttack) return;
    if (now < this.whirlwindReadyAt) return;
    this.whirlwindReadyAt = now + SPECIAL_MOVES.whirlwind.cooldownMs;
    if (Number.isFinite(msg.yaw)) this.yaw = msg.yaw;
    this.isBlocking = false;
    this.startAttack("whirlwind", now);
  }

  block(msg: BlockMessage): void {
    if (!this.alive || !msg) return;
    const now = Date.now();
    if (now < this.staggeredUntil) {
      this.isBlocking = false;
      return;
    }
    if (Number.isFinite(msg.yaw)) this.yaw = msg.yaw;
    if (msg.active) {
      if (this.activeAttack) {
        const spec = ATTACK_SPECS[this.activeAttack.kind];
        const elapsed = now - this.activeAttack.startedAt;
        if (elapsed < spec.windupMs * 0.65 || elapsed > spec.windupMs + spec.activeMs) {
          this.activeAttack = null;
        } else {
          return;
        }
      }
      if (!this.isBlocking) {
        this.isBlocking = true;
        this.blockStartedAt = now;
      }
    } else {
      this.isBlocking = false;
    }
  }

  dodge(msg: DodgeMessage): void {
    if (!this.alive || !msg) return;
    const now = Date.now();
    if (now < this.staggeredUntil || now < this.dodgeCooldownUntil) return;
    this.activeAttack = null;
    this.isBlocking = false;
    const swiftMult = now < this.swiftFeetUntil ? 0.78 : 1.0;
    this.dodgeUntil = now + COMBAT.DODGE_DURATION_MS;
    this.dodgeRemainingMs = COMBAT.DODGE_DURATION_MS;
    this.dodgeCooldownUntil = now + Math.round(COMBAT.DODGE_COOLDOWN_MS * swiftMult);
    this.dodgeInvulnUntil = now + COMBAT.DODGE_IFRAMES_MS;

    const finite = Number.isFinite(msg.dirX) && Number.isFinite(msg.dirZ);
    const len = finite ? Math.hypot(msg.dirX, msg.dirZ) : 0;
    if (finite && len > 0.01) {
      this.dodgeDirX = msg.dirX / len;
      this.dodgeDirZ = msg.dirZ / len;
    } else {
      this.dodgeDirX = Math.sin(this.yaw);
      this.dodgeDirZ = Math.cos(this.yaw);
    }
    if (Number.isFinite(msg.yaw)) this.yaw = msg.yaw;
  }

  useItem(msg: UseItemMessage): void {
    if (!this.alive || !msg) return;
    const idx = msg.slotIndex;
    if (!Number.isInteger(idx) || idx < 0 || idx >= COMBAT.INVENTORY_SLOTS) return;
    const slot = this.belt[idx];
    if (!slot || !slot.kind || slot.charges <= 0) return;

    const now = Date.now();
    if (now < this.staggeredUntil || now < this.dodgeUntil || now < this.hurtUntil || this.activeAttack) return;

    const kind = slot.kind;
    if (kind === "healing_flask") {
      this.hp = Math.min(this.maxHp, this.hp + COMBAT.HEALING_FLASK_HP);
    } else if (kind === "posture_tonic") {
      this.posture = 0;
      this.staggeredUntil = 0;
      this.tonicUntil = now + POWER_UPS.posture_tonic.durationMs;
    } else if (kind === "warriors_fury") {
      this.furyUntil = now + POWER_UPS.warriors_fury.durationMs;
    } else if (kind === "iron_will") {
      this.ironWillUntil = now + POWER_UPS.iron_will.durationMs;
    } else if (kind === "swift_feet") {
      this.swiftFeetUntil = now + POWER_UPS.swift_feet.durationMs;
    }
    this.itemAnimUntil = now + 400;
    this.itemAnimName = "use_item";

    slot.charges -= 1;
    if (slot.charges <= 0) {
      slot.kind = "";
      slot.charges = 0;
    }
    this.cb.onCombatEvent({
      kind: "powerup_use",
      x: this.x,
      y: this.y + 1.2,
      z: this.z,
      yaw: this.yaw,
      attackerId: OFFLINE_SESSION_ID,
      attackerName: this.name,
      powerUpKind: kind,
    });
  }

  castSelectedArt(msg: CastSelectedArtMessage): void {
    if (!msg || !Number.isFinite(msg.yaw)) return;
    this.experimentalArt(this.selectedArt, msg.yaw, false);
  }

  experimentalArt(art: string, yaw: number, preview: boolean): void {
    if (!this.alive) return;
    if (!Object.prototype.hasOwnProperty.call(EXPERIMENTAL_ARTS, art)) return;
    const artKind = art as ExperimentalArtKind;
    const now = Date.now();

    if (
      !preview &&
      (now < this.staggeredUntil ||
        now < this.dodgeUntil ||
        now < this.hurtUntil ||
        this.activeAttack ||
        now < (this.artReadyAt[artKind] ?? 0))
    ) {
      return;
    }
    if (Number.isFinite(yaw)) this.yaw = yaw;
    const artCooldowns: Partial<Record<ExperimentalArtKind, number>> = {
      sakura_dance: 7500,
      mortal_draw: 10000,
      mortal_draw_empowered: 10000,
      ichimonji_double: 7500,
      ashina_cross: 6500,
      dragon_flash: 9000,
      whirlwind_slash: 5500,
      shadowrush: 8500,
      spiral_cloud_passage: 10000,
      one_mind: 11500,
    };
    if (!preview) {
      this.isBlocking = false;
      this.activeAttack = null;
      this.artReadyAt[artKind] = now + (artCooldowns[artKind] ?? 6500);
    }

    this.cb.onExperimentalArt({
      art: artKind,
      attackerId: OFFLINE_SESSION_ID,
      attackerName: this.name,
      x: this.x,
      y: this.y,
      z: this.z,
      yaw: this.yaw,
      preview,
    });

    if (preview) return;

    const fwd = forwardFromYaw(this.yaw);
    const dmg = Math.round(
      (artKind === "mortal_draw_empowered" ? 36 : 26) * (now < this.furyUntil ? COMBAT.FURY_DAMAGE_MULT : 1)
    );
    const postureDmg = Math.round(dmg * 1.15);
    this.enemies.forEach((e) => {
      if (!e.alive || (this.team && e.team === this.team)) return;
      const dx = e.x - this.x;
      const dz = e.z - this.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 4.2) return;
      const dot = dist > 0.01 ? (dx / dist) * fwd.x + (dz / dist) * fwd.z : 1;
      if (dot < -0.25) return;
      this.damageEnemy(e, dmg, postureDmg, true, OFFLINE_SESSION_ID, this.name, now);
    });
  }

  castAbility(msg: CastAbilityMessage): void {
    if (!this.alive || !msg) return;
    const ability = msg.ability;
    if (!Object.prototype.hasOwnProperty.call(PLAYER_ABILITIES, ability)) return;
    const spec = PLAYER_ABILITIES[ability];
    const now = Date.now();
    if (now < this.staggeredUntil || now < this.dodgeUntil || now < this.hurtUntil || now < this.abilityReadyAt) {
      return;
    }
    const yaw = Number.isFinite(msg.yaw) ? msg.yaw : this.yaw;
    const pitch = typeof msg.pitch === "number" && Number.isFinite(msg.pitch) ? msg.pitch : 0.02;
    this.yaw = yaw;
    this.isBlocking = false;
    this.selectedAbility = ability;
    this.abilityReadyAt = now + spec.cooldownMs;
    this.itemAnimUntil = now + 380;
    this.itemAnimName =
      ability === "fireball" ? "cast_fireball" : ability === "arcane_spell" ? "cast_arcane" : "shoot_stun";

    const fwd = forwardFromYaw(yaw);
    const ox = this.x + fwd.x * 0.95;
    const oy = this.y + 1.38;
    const oz = this.z + fwd.z * 0.95;

    if (ability === "arcane_spell") {
      let nearestId: string | undefined;
      let best = 22 * 22;
      this.enemies.forEach((e) => {
        if (!e.alive || (this.team && e.team === this.team)) return;
        const dSq = (e.x - this.x) ** 2 + (e.z - this.z) ** 2;
        if (dSq < best) {
          best = dSq;
          nearestId = e.id;
        }
      });
      for (const off of [-0.14, 0.14]) {
        this.spawnProjectile(
          "arcane_orb",
          OFFLINE_SESSION_ID,
          ox,
          oy,
          oz,
          yaw + off,
          pitch,
          spec.speed,
          Math.round(spec.hpDamage * 0.6),
          Math.round(spec.postureDamage * 0.6),
          spec.aoeRadius,
          undefined,
          nearestId,
          1800,
          now
        );
      }
    } else {
      this.spawnProjectile(
        spec.projectileKind,
        OFFLINE_SESSION_ID,
        ox,
        oy,
        oz,
        yaw,
        pitch,
        spec.speed,
        spec.hpDamage,
        spec.postureDamage,
        spec.aoeRadius,
        spec.stunMs,
        undefined,
        ability === "stun_gun" ? 950 : 1700,
        now
      );
    }

    this.cb.onCombatEvent({
      kind: ability === "stun_gun" ? "stun_shot" : "spell_cast",
      x: ox,
      y: oy,
      z: oz,
      yaw,
      attackerId: OFFLINE_SESSION_ID,
      attackerName: this.name,
      abilityKind: ability,
    });
  }

  interactGate(): void {
    if (!this.alive || this.gameMode === "team_3v3" || this.gameMode === "ffa") return;
    const now = Date.now();
    if (this.waveActive || now < this.gateCooldownUntil) return;
    const dist = Math.hypot(this.x - ARENA.NORTH_GATE.leverX, this.z - ARENA.NORTH_GATE.leverZ);
    if (dist > ARENA.NORTH_GATE.interactRadius + 0.9) return;

    this.gateOpen = true;
    this.gateOpenUntil = now + 3200;
    this.gateCooldownUntil = now + COMBAT.GATE_COOLDOWN_MS;
    this.gateActivations += 1;

    this.cb.onCombatEvent({
      kind: "gate_open",
      x: ARENA.NORTH_GATE.x,
      y: 2.2,
      z: ARENA.NORTH_GATE.z,
      attackerId: OFFLINE_SESSION_ID,
      attackerName: this.name,
    });

    if (this.gameMode === "boss_rush") {
      const nextTrial = Math.min(BOSS_RUSH_TRIALS.length, this.bossTrial + 1);
      const trial = BOSS_RUSH_TRIALS[nextTrial - 1] ?? BOSS_RUSH_TRIALS[0];
      this.bossTrial = trial.trial;
      this.bossTrialTitle = trial.title;
      this.wave = trial.trial;
      this.waveActive = true;
      this.waveTitle = trial.title;
      this.totalEnemiesInWave = trial.bosses.length;
      this.waveQueue = [...trial.bosses];
      this.waveMaxConcurrent = trial.bosses.length;
      this.waveHpScale = 1 + (trial.trial - 1) * 0.08;
      this.cb.onCombatEvent({
        kind: "boss_trial_start",
        x: ARENA.NORTH_GATE.x,
        y: 2.4,
        z: ARENA.NORTH_GATE.z,
        attackerId: OFFLINE_SESSION_ID,
        attackerName: this.name,
        wave: trial.trial,
        waveTitle: trial.title,
      });
    } else {
      const nextWave = this.wave + 1;
      const plan = getWavePlan(nextWave);
      this.wave = nextWave;
      this.waveActive = true;
      this.waveTitle = plan.title;
      this.totalEnemiesInWave = plan.enemies.length;
      this.waveQueue = [...plan.enemies];
      this.waveMaxConcurrent = plan.maxConcurrent;
      this.waveHpScale = plan.hpScale;
      this.cb.onCombatEvent({
        kind: "wave_start",
        x: ARENA.NORTH_GATE.x,
        y: 2.4,
        z: ARENA.NORTH_GATE.z,
        attackerId: OFFLINE_SESSION_ID,
        attackerName: this.name,
        wave: nextWave,
        waveTitle: plan.title,
      });
    }

    const first = this.waveQueue.shift();
    if (first) this.spawnEnemy(first, this.waveHpScale);
    this.nextWaveSpawnAt = now + COMBAT.WAVE_SPAWN_INTERVAL_MS;
    if (this.pickups.size < COMBAT.MAX_ARENA_PICKUPS) this.spawnPickups(1);
  }

  playerLoadout(msg: PlayerLoadoutMessage): void {
    if (!msg) return;
    if (msg.skin && Object.prototype.hasOwnProperty.call(PLAYER_SKINS, msg.skin)) {
      this.skin = msg.skin;
    }
    if (msg.combatArt && Object.prototype.hasOwnProperty.call(EXPERIMENTAL_ARTS, msg.combatArt)) {
      this.selectedArt = msg.combatArt;
    }
  }

  respawnModeSet(msg: RespawnModeMessage): void {
    if (!msg || (msg.mode !== "infinite" && msg.mode !== "wave_end")) return;
    this.respawnMode = msg.mode;
    if (msg.mode === "infinite" && !this.alive) this.revivePlayer();
  }

  arenaMapSet(msg: ArenaMapMessage): void {
    if (!msg || !Object.prototype.hasOwnProperty.call(ARENA_MAPS, msg.map)) return;
    this.arenaMap = msg.map;
  }

  gameModeSet(mode: GameMode): void {
    if (mode !== "waves" && mode !== "team_3v3" && mode !== "boss_rush" && mode !== "ffa") return;
    this.gameMode = mode;
    this.enemies.clear();
    this.projectiles.clear();
    this.wave = 0;
    this.waveActive = false;
    this.waveTitle = "";
    this.totalEnemiesInWave = 0;
    this.waveQueue = [];
    this.bossTrial = 0;
    this.bossTrialTitle = "";
    this.teamMatchActive = false;
    this.teamRoundActive = false;
    this.teamRound = 0;
    this.teamRedScore = 0;
    this.teamBlueScore = 0;
    this.teamRoundWinner = "";
    this.teamMatchWinner = "";
    this.teamIntermissionUntil = 0;
    this.ffaWinnerName = "";
    this.ffaZoneOwnerId = "";
    this.ffaZoneProgress = 0;
    this.ffaZoneMs = 0;
    this.team = mode === "team_3v3" ? "red" : "";
    if (!this.alive) this.revivePlayer();
  }

  joinTeam(team: TeamSide): void {
    if (this.gameMode === "team_3v3" && !this.teamMatchActive && (team === "red" || team === "blue")) {
      this.team = team;
    }
  }

  setTeamFillBots(enabled: boolean): void {
    if (!this.teamMatchActive) this.teamFillBots = Boolean(enabled);
  }

  startTeamMatch(): void {
    if (this.gameMode !== "team_3v3") return;
    this.teamMatchActive = true;
    this.teamRound = 0;
    this.teamRedScore = 0;
    this.teamBlueScore = 0;
    this.teamMatchWinner = "";
    this.startTeamRound();
  }

  rematchTeam(): void {
    if (this.gameMode === "team_3v3" && !this.teamMatchActive) {
      this.startTeamMatch();
    }
  }

  startFfaMatch(): void {
    if (this.gameMode !== "ffa") return;
    this.ffaWinnerName = "";
    this.ffaScore = 0;
    this.ffaZoneOwnerId = "";
    this.ffaZoneProgress = 0;
    this.enemies.clear();
    this.projectiles.clear();
    this.revivePlayer();
    const kinds: EnemyKind[] = ["mist_shinobi", "pyromancer", "assassin", "stun_drone", "dire_wolf"];
    for (let i = 0; i < FFA_CONFIG.BOT_COUNT; i++) {
      this.spawnEnemy(kinds[i % kinds.length], 0.9, "", true);
    }
    this.cb.onCombatEvent({
      kind: "wave_start",
      x: 0,
      y: 2,
      z: 0,
      wave: 1,
      waveTitle: "Mythic Free-For-All (Offline Bots)",
    });
  }

  toggleInfiniteHealth(enabled: boolean): void {
    this.infiniteHealth = Boolean(enabled);
    if (this.infiniteHealth) {
      this.hp = this.maxHp;
      this.alive = true;
    }
  }

  partyChat(text: string): void {
    const clean = text.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, 220);
    if (!clean) return;
    this.cb.onChat({
      senderId: OFFLINE_SESSION_ID,
      senderName: `${this.name} (Offline)`,
      text: clean,
      sentAt: Date.now(),
    });
  }

  private startTeamRound(): void {
    this.teamRound += 1;
    this.teamRoundActive = true;
    this.teamRoundWinner = "";
    this.enemies.clear();
    this.projectiles.clear();
    this.revivePlayer();
    const myTeam: TeamSide = this.team === "blue" ? "blue" : "red";
    this.x = myTeam === "red" ? -14.5 : 14.5;
    this.z = 0;
    this.yaw = myTeam === "red" ? Math.PI * 0.5 : -Math.PI * 0.5;

    const allyTeam = myTeam;
    const foeTeam: TeamSide = myTeam === "red" ? "blue" : "red";
    const botKinds: EnemyKind[] = ["legionary", "assassin", "skirmisher"];
    for (let i = 0; i < 2; i++) {
      this.spawnEnemy(botKinds[i % botKinds.length], 1.0, allyTeam, true, i);
    }
    for (let i = 0; i < 3; i++) {
      this.spawnEnemy(botKinds[i % botKinds.length], 1.0, foeTeam, true, i);
    }
  }

  private startAttack(kind: AttackKind, now: number): void {
    this.activeAttack = { kind, startedAt: now, hitIds: new Set() };
    const isHeavy = kind !== "light1" && kind !== "light2";
    this.cb.onCombatEvent({
      kind: "swing",
      x: this.x,
      y: this.y + 1.2,
      z: this.z,
      yaw: this.yaw,
      attackerId: OFFLINE_SESSION_ID,
      attackerName: this.name,
      heavy: isHeavy,
      moveKind: kind,
    });
    this.cb.onCombatEvent({
      kind: "special_vfx",
      x: this.x,
      y: this.y + 1.15,
      z: this.z,
      yaw: this.yaw,
      attackerId: OFFLINE_SESSION_ID,
      attackerName: this.name,
      moveKind: kind,
      heavy: isHeavy,
    });
  }

  private spawnEnemy(
    kind: EnemyKind,
    hpScale: number,
    team: TeamSide | "" = "",
    isBot = false,
    slotOffset = 0
  ): void {
    const arch = ENEMY_ARCHETYPES[kind] ?? ENEMY_ARCHETYPES.skirmisher;
    const id = `off_enemy_${this.nextEnemySeq++}`;
    let sx = (Math.random() - 0.5) * 10;
    let sz = ARENA.NORTH_GATE.emergeZ + (Math.random() - 0.5) * 3;
    if (team === "red") {
      sx = -14.5;
      sz = (slotOffset - 0.5) * 4;
    } else if (team === "blue") {
      sx = 14.5;
      sz = (slotOffset - 1) * 4;
    } else if (this.gameMode === "ffa") {
      const angle = Math.random() * Math.PI * 2;
      sx = Math.cos(angle) * 14;
      sz = Math.sin(angle) * 14;
    }
    const clamped = clampToArena(sx, sz, ARENA.ENTITY_RADIUS, false, this.arenaMap);
    const maxHp = Math.round(arch.maxHp * hpScale);
    const now = Date.now();
    this.enemies.set(id, {
      id,
      name: isBot ? `${arch.name} [AI]` : arch.name,
      kind,
      x: clamped.x,
      y: 0,
      z: clamped.z,
      yaw: yawFromDelta(this.x - clamped.x, this.z - clamped.z),
      hp: maxHp,
      maxHp,
      posture: 0,
      maxPosture: arch.maxPosture,
      action: "idle",
      attackKind: "light",
      isBlocking: false,
      telegraph: "",
      alive: true,
      deadAt: 0,
      team,
      combatArt: "ashina_cross",
      isBot,
      staggeredUntil: 0,
      hurtUntil: 0,
      lastPostureHitAt: 0,
      windupUntil: 0,
      attackEndsAt: 0,
      attackCooldownUntil: now + 900,
      nextBlockDecisionAt: now + 600,
      hitApplied: false,
      strafeDir: Math.random() < 0.5 ? -1 : 1,
    });
  }

  private spawnPickups(count: number): void {
    for (let i = 0; i < count; i++) {
      if (this.pickups.size >= COMBAT.MAX_ARENA_PICKUPS) break;
      const id = `off_pu_${this.nextPickupSeq++}`;
      const kind = ALL_POWERUP_KINDS[Math.floor(Math.random() * ALL_POWERUP_KINDS.length)];
      const angle = Math.random() * Math.PI * 2;
      const r = 6 + Math.random() * (ARENA.PLAYABLE_RADIUS - 10);
      const pos = clampToArena(Math.cos(angle) * r, Math.sin(angle) * r, 0.9, false, this.arenaMap);
      this.pickups.set(id, {
        id,
        kind,
        x: pos.x,
        z: pos.z,
      });
    }
  }

  private spawnProjectile(
    kind: ProjectileKind,
    ownerId: string,
    x: number,
    y: number,
    z: number,
    yaw: number,
    pitch: number,
    speed: number,
    hpDamage: number,
    postureDamage: number,
    aoeRadius: number | undefined,
    stunMs: number | undefined,
    homingTargetId: string | undefined,
    lifetimeMs: number,
    now: number
  ): void {
    const id = `off_proj_${this.nextProjSeq++}`;
    const cp = Math.max(-0.95, Math.min(1.15, pitch));
    const fwd = forwardFromYaw(yaw);
    const vx = fwd.x * Math.cos(cp) * speed;
    const vy = Math.sin(cp) * speed;
    const vz = fwd.z * Math.cos(cp) * speed;
    this.projectiles.set(id, {
      id,
      kind,
      ownerId,
      x,
      y,
      z,
      vx,
      vy,
      vz,
      yaw,
      hpDamage,
      postureDamage,
      aoeRadius,
      stunMs,
      homingTargetId,
      expiresAt: now + lifetimeMs,
    });
  }

  private revivePlayer(): void {
    const spawn = ARENA.PLAYER_SPAWNS[0];
    this.x = spawn.x;
    this.y = 0;
    this.z = spawn.z;
    this.yaw = spawn.yaw;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.moveX = 0;
    this.moveZ = 0;
    this.jumpPressed = false;
    this.jumpHeld = false;
    this.grounded = true;
    this.jumpGraceUntil = 0;
    this.flightOriginX = spawn.x;
    this.flightOriginZ = spawn.z;
    this.isFlying = false;
    this.flightFuelMs = FLIGHT.MAX_FUEL_MS;
    this.flightUsedThisJump = false;
    this.hp = this.maxHp;
    this.posture = 0;
    this.alive = true;
    this.isBlocking = false;
    this.staggeredUntil = 0;
    this.hurtUntil = 0;
    this.dodgeUntil = 0;
    this.dodgeRemainingMs = 0;
    this.activeAttack = null;
    this.moveAnim = "idle";
  }

  private step(): void {
    const now = Date.now();
    const dtSec = Math.min(0.1, Math.max(0.005, (now - this.lastTickAt) / 1000));
    this.lastTickAt = now;

    if (this.gateOpen && now >= this.gateOpenUntil) this.gateOpen = false;

    this.stepPlayer(now, dtSec);
    this.stepPlayerAttack(now, dtSec);
    this.stepProjectiles(now, dtSec);
    this.stepEnemies(now, dtSec);

    if (this.pickups.size < COMBAT.MAX_ARENA_PICKUPS && now >= this.nextPickupSpawnAt) {
      this.spawnPickups(1);
      this.nextPickupSpawnAt = now + COMBAT.PICKUP_RESPAWN_MS;
    }

    this.stepModes(now, dtSec * 1000);

    // Player posture decay (matches CombatEngine.ts: faster while blocking & Posture Tonic, slower at low HP)
    if (this.alive && this.posture > 0 && now >= this.staggeredUntil) {
      const tonicMult = now < this.tonicUntil ? 2.0 : 1.0;
      const delay = tonicMult > 1 ? COMBAT.POSTURE_DECAY_DELAY_MS * 0.45 : COMBAT.POSTURE_DECAY_DELAY_MS;
      if (now - this.lastPostureHitAt >= delay) {
        const hpRatio = Math.max(0.25, this.hp / Math.max(1, this.maxHp));
        const blockMult = this.isBlocking ? COMBAT.POSTURE_BLOCK_DECAY_MULT : 1.0;
        const decay = COMBAT.POSTURE_DECAY_PER_SEC * hpRatio * blockMult * tonicMult * dtSec;
        this.posture = Math.max(0, this.posture - decay);
      }
    }

    // Enemy posture decay (matches CombatEngine.ts)
    this.enemies.forEach((e) => {
      if (e.alive && e.posture > 0 && now >= e.staggeredUntil && now - e.lastPostureHitAt >= COMBAT.POSTURE_DECAY_DELAY_MS) {
        const hpRatio = Math.max(0.25, e.hp / Math.max(1, e.maxHp));
        const blockMult = e.isBlocking ? COMBAT.POSTURE_BLOCK_DECAY_MULT : 1.0;
        e.posture = Math.max(0, e.posture - COMBAT.POSTURE_DECAY_PER_SEC * hpRatio * blockMult * dtSec);
      }
    });

    this.emitSnapshot(now);
  }

  private stepPlayer(now: number, dtSec: number): void {
    if (!this.alive) {
      const canAutoRespawn =
        this.gameMode === "ffa" ||
        (this.gameMode !== "team_3v3" &&
          (this.respawnMode === "infinite" || !this.waveActive || this.respawnMode === "wave_end"));
      if (canAutoRespawn && now - this.deadAt >= COMBAT.RESPAWN_DELAY_MS) {
        if ((this.gameMode === "waves" || this.gameMode === "boss_rush") && this.respawnMode === "wave_end" && this.waveActive) {
          // Solo wipe in wave_end mode resets the current wave so the player is never soft-locked
          this.waveActive = false;
          this.waveQueue = [];
          this.enemies.clear();
          this.projectiles.clear();
          this.wave = Math.max(0, this.wave - 1);
          if (this.gameMode === "boss_rush") this.bossTrial = Math.max(0, this.bossTrial - 1);
        }
        this.revivePlayer();
      }
      return;
    }

    if (now - this.lastMoveAt > 120) {
      this.moveX = 0;
      this.moveZ = 0;
      this.jumpHeld = false;
    }

    const locked = now < this.staggeredUntil;
    const dodging = now < this.dodgeUntil;
    const canMove = !locked;
    const jumpPressed = this.jumpPressed;
    this.jumpPressed = false;

    if (jumpPressed && canMove) {
      if (this.grounded) {
        const swift = now < this.swiftFeetUntil ? COMBAT.SWIFT_FEET_SPEED_MULT : 1;
        this.vy = COMBAT.PLAYER_JUMP_VELOCITY * swift;
        this.grounded = false;
        this.jumpGraceUntil = now + 180;
        this.flightOriginX = this.x;
        this.flightOriginZ = this.z;
        this.flightUsedThisJump = false;
      } else if (this.flightFuelMs > 40) {
        this.jumpGraceUntil = now;
        this.vy = Math.max(this.vy, FLIGHT.IGNITION_MIN_VY);
      }
    }

    const canPropel =
      canMove &&
      !this.grounded &&
      now >= this.jumpGraceUntil &&
      this.jumpHeld &&
      this.flightFuelMs > 0;
    this.isFlying = canPropel;

    if (canPropel) {
      this.flightUsedThisJump = true;
      const alphaY = 1 - Math.exp(-FLIGHT.THRUST_ACCEL_Y * dtSec);
      this.vy += (FLIGHT.ASCEND_SPEED - this.vy) * alphaY;
      this.y = Math.min(FLIGHT.MAX_Y, this.y + this.vy * dtSec);
      if (this.y >= FLIGHT.MAX_Y) this.vy = Math.min(0, this.vy);
      this.flightFuelMs = Math.max(0, this.flightFuelMs - dtSec * 1000);
      if (this.flightFuelMs <= 0) this.isFlying = false;
    } else if (!this.grounded) {
      this.vy -= COMBAT.PLAYER_GRAVITY * dtSec;
      this.y += this.vy * dtSec;
      if (this.y <= 0) {
        this.y = 0;
        this.vy = 0;
        this.grounded = true;
        this.isFlying = false;
        this.flightUsedThisJump = false;
      }
    }

    if (this.grounded && !this.isFlying && this.y <= 0) {
      this.flightFuelMs = Math.min(FLIGHT.MAX_FUEL_MS, this.flightFuelMs + FLIGHT.RECHARGE_PER_SEC * dtSec);
    }

    // Exact dodge step parity with ColosseumRoom.ts:2491-2508
    if (dodging) {
      const swiftMult = now < this.swiftFeetUntil ? COMBAT.SWIFT_FEET_SPEED_MULT : 1.0;
      const tickMs = dtSec * 1000;
      const stepMs = this.dodgeRemainingMs > 0 ? Math.min(tickMs, this.dodgeRemainingMs) : tickMs;
      if (this.dodgeRemainingMs > 0) {
        this.dodgeRemainingMs = Math.max(0, this.dodgeRemainingMs - stepMs);
      }
      const stepDist = COMBAT.PLAYER_DODGE_SPEED * 0.72 * swiftMult * (stepMs / 1000);
      const clamped = clampToArena(
        this.x + this.dodgeDirX * stepDist,
        this.z + this.dodgeDirZ * stepDist,
        ARENA.ENTITY_RADIUS,
        false,
        this.arenaMap
      );
      this.x = clamped.x;
      this.z = clamped.z;
      this.vx = 0;
      this.vz = 0;
      this.moveAnim = "dodge";
    } else {
      // Exact horizontal acceleration, air steer, coast drag, wall slide & flight burst clamp (ColosseumRoom.ts:918-1004)
      const inputMagnitude = Math.hypot(this.moveX, this.moveZ);
      const inputX = inputMagnitude > 1 ? this.moveX / inputMagnitude : this.moveX;
      const inputZ = inputMagnitude > 1 ? this.moveZ / inputMagnitude : this.moveZ;
      const hasInput = inputMagnitude > 0.05 && canMove;
      const swift = now < this.swiftFeetUntil ? COMBAT.SWIFT_FEET_SPEED_MULT : 1;
      const baseSpeed = this.isBlocking
        ? COMBAT.PLAYER_BLOCK_SPEED
        : this.activeAttack
          ? COMBAT.PLAYER_MOVE_SPEED * 0.35
          : COMBAT.PLAYER_MOVE_SPEED;
      const horizontalMode = this.grounded ? 1 : FLIGHT.FLY_SPEED_MULT;
      let targetSpeed = hasInput ? baseSpeed * swift * horizontalMode : 0;

      if (this.flightUsedThisJump && !this.grounded) {
        const distance = Math.hypot(this.x - this.flightOriginX, this.z - this.flightOriginZ);
        const remaining = Math.max(0, FLIGHT.MAX_BURST_DISTANCE - distance);
        const maxFlightSpeed = FLIGHT.MAX_BURST_DISTANCE / (FLIGHT.MAX_FUEL_MS / 1000);
        targetSpeed = Math.min(targetSpeed, maxFlightSpeed, remaining * 18);
      }

      const response = this.grounded
        ? hasInput
          ? 30
          : 22
        : hasInput
          ? this.isFlying
            ? FLIGHT.FLY_ACCEL_XZ
            : FLIGHT.AIR_STEER_ACCEL
          : FLIGHT.AIR_COAST_DRAG;
      const blend = 1 - Math.exp(-response * dtSec);
      this.vx += (inputX * targetSpeed - this.vx) * blend;
      this.vz += (inputZ * targetSpeed - this.vz) * blend;

      const desiredX = this.x + this.vx * dtSec;
      const desiredZ = this.z + this.vz * dtSec;
      const clamped = clampToArena(desiredX, desiredZ, ARENA.ENTITY_RADIUS, false, this.arenaMap);
      const pushX = clamped.x - desiredX;
      const pushZ = clamped.z - desiredZ;
      const pushLen = Math.hypot(pushX, pushZ);
      if (pushLen > 0.0005) {
        const nx = pushX / pushLen;
        const nz = pushZ / pushLen;
        const intoWall = this.vx * nx + this.vz * nz;
        if (intoWall < 0) {
          this.vx -= intoWall * nx;
          this.vz -= intoWall * nz;
        }
      }
      this.x = clamped.x;
      this.z = clamped.z;

      if (this.flightUsedThisJump && !this.grounded) {
        const dx = this.x - this.flightOriginX;
        const dz = this.z - this.flightOriginZ;
        const distance = Math.hypot(dx, dz);
        if (distance > FLIGHT.MAX_BURST_DISTANCE) {
          const scale = FLIGHT.MAX_BURST_DISTANCE / distance;
          this.x = this.flightOriginX + dx * scale;
          this.z = this.flightOriginZ + dz * scale;
          const nx = dx / distance;
          const nz = dz / distance;
          const intoLimit = this.vx * nx + this.vz * nz;
          if (intoLimit > 0) {
            this.vx -= intoLimit * nx;
            this.vz -= intoLimit * nz;
          }
        }
      }

      const isMoving = inputMagnitude > 0.05 || Math.hypot(this.vx, this.vz) > 0.6;
      if (this.isFlying && this.y > 0.25) this.moveAnim = "fly";
      else if (!this.grounded || this.y > 0.12) this.moveAnim = "jump";
      else if (isMoving) this.moveAnim = "run";
      else this.moveAnim = "idle";
    }

    // Pickup collection
    this.pickups.forEach((pu, id) => {
      if (Math.hypot(this.x - pu.x, this.z - pu.z) <= COMBAT.PICKUP_COLLECT_RADIUS) {
        const slot = this.belt.find((s) => s.kind === pu.kind) ?? this.belt.find((s) => s.kind === "");
        if (slot) {
          slot.kind = pu.kind;
          slot.charges = Math.min(3, slot.charges + 1);
          this.pickups.delete(id);
          this.cb.onCombatEvent({
            kind: "pickup_collect",
            x: pu.x,
            y: 0.7,
            z: pu.z,
            attackerId: OFFLINE_SESSION_ID,
            attackerName: this.name,
            powerUpKind: pu.kind,
          });
        }
      }
    });
  }

  private stepPlayerAttack(now: number, dtSec: number): void {
    if (!this.activeAttack) return;
    const spec = ATTACK_SPECS[this.activeAttack.kind];
    const elapsed = now - this.activeAttack.startedAt;
    if (elapsed >= spec.windupMs + spec.activeMs + spec.recoveryMs) {
      if (this.activeAttack.kind === "light1" || this.activeAttack.kind === "light2") {
        this.lastLightEndedAt = now;
      }
      this.activeAttack = null;
      return;
    }
    if (elapsed < spec.windupMs || elapsed > spec.windupMs + spec.activeMs) return;

    const fwd = forwardFromYaw(this.yaw);
    if (spec.lungeSpeed) {
      const clamped = clampToArena(
        this.x + fwd.x * spec.lungeSpeed * dtSec,
        this.z + fwd.z * spec.lungeSpeed * dtSec,
        ARENA.ENTITY_RADIUS,
        false,
        this.arenaMap
      );
      this.x = clamped.x;
      this.z = clamped.z;
    }
    const dmgMult = now < this.furyUntil ? COMBAT.FURY_DAMAGE_MULT : 1;
    const isHeavy = this.activeAttack.kind !== "light1" && this.activeAttack.kind !== "light2";
    this.enemies.forEach((e) => {
      if (!e.alive || this.activeAttack?.hitIds.has(e.id)) return;
      if (this.team && e.team === this.team) return;
      if (Math.abs(this.y - e.y) > 1.85) return;
      const dx = e.x - this.x;
      const dz = e.z - this.z;
      const dist = Math.hypot(dx, dz);
      if (dist > spec.range) return;
      if (spec.arcDot > -0.99 && dist > 0.45) {
        const dot = (dx / dist) * fwd.x + (dz / dist) * fwd.z;
        if (dot < spec.arcDot) return;
      }
      this.activeAttack!.hitIds.add(e.id);
      this.damageEnemy(
        e,
        Math.round(spec.hpDamage * dmgMult),
        Math.round(spec.postureDamage * dmgMult),
        isHeavy,
        OFFLINE_SESSION_ID,
        this.name,
        now
      );
    });
  }

  private damageEnemy(
    e: OfflineEnemy,
    hpDmg: number,
    postureDmg: number,
    heavy: boolean,
    attackerId: string,
    attackerName: string,
    now: number,
    stunMs = 0
  ): void {
    if (!e.alive) return;
    if (e.isBlocking && now >= e.staggeredUntil) {
      e.posture = Math.min(e.maxPosture, e.posture + Math.round(postureDmg * 0.7));
      e.lastPostureHitAt = now;
      this.cb.onCombatEvent({
        kind: "block",
        x: e.x,
        y: 1.3,
        z: e.z,
        attackerId,
        targetId: e.id,
      });
    } else {
      const staggerMult = now < e.staggeredUntil ? COMBAT.STAGGER_DAMAGE_MULT : 1;
      const finalHpDmg = Math.round(hpDmg * staggerMult);
      e.hp = Math.max(0, e.hp - finalHpDmg);
      e.posture = Math.min(e.maxPosture, e.posture + postureDmg);
      e.lastPostureHitAt = now;
      e.hurtUntil = now + 260;
      if (stunMs > 0) {
        e.staggeredUntil = Math.max(e.staggeredUntil, now + stunMs);
        e.windupUntil = 0;
        e.isBlocking = false;
      }
      this.cb.onCombatEvent({
        kind: "hit",
        x: e.x,
        y: 1.3,
        z: e.z,
        attackerId,
        attackerName,
        targetId: e.id,
        targetName: e.name,
        damage: finalHpDmg,
        heavy,
      });
    }

    if (e.posture >= e.maxPosture && e.hp > 0 && now >= e.staggeredUntil) {
      e.staggeredUntil = now + COMBAT.STAGGER_DURATION_MS;
      e.isBlocking = false;
      e.windupUntil = 0;
      e.posture = 0;
      this.cb.onCombatEvent({
        kind: "stagger",
        x: e.x,
        y: 1.4,
        z: e.z,
        attackerId,
        targetId: e.id,
        targetName: e.name,
      });
    }

    if (e.hp <= 0) {
      e.alive = false;
      e.deadAt = now;
      e.action = "dead";
      e.isBlocking = false;
      e.telegraph = "";
      this.skeletonsDefeated += 1;
      if (attackerId === OFFLINE_SESSION_ID) {
        this.kills += 1;
        if (this.gameMode === "ffa") this.ffaScore += 1;
      }
      this.cb.onCombatEvent({
        kind: "kill",
        x: e.x,
        y: 1.2,
        z: e.z,
        attackerId,
        attackerName,
        targetId: e.id,
        targetName: e.name,
        enemyKind: e.kind,
      });
    }
  }

  private stepProjectiles(now: number, dtSec: number): void {
    this.projectiles.forEach((p, id) => {
      if (now >= p.expiresAt) {
        this.projectiles.delete(id);
        return;
      }
      if (p.homingTargetId) {
        const tgt = this.enemies.get(p.homingTargetId);
        if (tgt && tgt.alive) {
          const dx = tgt.x - p.x;
          const dy = (tgt.y + 1.1) - p.y;
          const dz = tgt.z - p.z;
          const dist = Math.hypot(dx, dy, dz);
          if (dist > 0.2) {
            const speed = Math.hypot(p.vx, p.vy, p.vz) || 14;
            p.vx = p.vx * 0.85 + (dx / dist) * speed * 0.15;
            p.vy = p.vy * 0.85 + (dy / dist) * speed * 0.15;
            p.vz = p.vz * 0.85 + (dz / dist) * speed * 0.15;
          }
        }
      }
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
      p.z += p.vz * dtSec;

      if (Math.hypot(p.x, p.z) > ARENA.PLAYABLE_RADIUS || p.y < 0 || p.y > 14) {
        this.projectiles.delete(id);
        return;
      }

      if (p.ownerId === OFFLINE_SESSION_ID) {
        let hitEnemy: OfflineEnemy | null = null;
        for (const e of this.enemies.values()) {
          if (!e.alive || (this.team && e.team === this.team)) continue;
          const horiz = Math.hypot(e.x - p.x, e.z - p.z);
          const vert = Math.abs(e.y + 1.1 - p.y);
          if (horiz <= 1.25 && vert <= 1.8) {
            hitEnemy = e;
            break;
          }
        }
        if (hitEnemy) {
          if (p.aoeRadius && p.aoeRadius > 1.25) {
            for (const e of this.enemies.values()) {
              if (!e.alive || (this.team && e.team === this.team)) continue;
              if (Math.hypot(e.x - p.x, e.z - p.z) <= p.aoeRadius) {
                this.damageEnemy(e, p.hpDamage, p.postureDamage, true, OFFLINE_SESSION_ID, this.name, now, p.stunMs ?? 0);
              }
            }
          } else {
            this.damageEnemy(hitEnemy, p.hpDamage, p.postureDamage, true, OFFLINE_SESSION_ID, this.name, now, p.stunMs ?? 0);
          }
          this.cb.onCombatEvent({
            kind: "spell_cast",
            x: p.x,
            y: p.y,
            z: p.z,
            attackerId: OFFLINE_SESSION_ID,
          });
          this.projectiles.delete(id);
        }
      }
    });
  }

  private stepEnemies(now: number, dtSec: number): void {
    this.enemies.forEach((e, id) => {
      if (!e.alive) {
        if (now - e.deadAt > 2200) this.enemies.delete(id);
        return;
      }
      if (now < e.staggeredUntil) {
        e.action = "staggered";
        e.isBlocking = false;
        e.telegraph = "";
        return;
      }
      if (now < e.hurtUntil && e.windupUntil === 0) {
        e.action = "hurt";
        return;
      }

      // Pick nearest opposing target (player or opposing team bot)
      let tx = this.x;
      let tz = this.z;
      let targetIsPlayer = this.alive && (!this.team || e.team !== this.team);
      let bestDist = targetIsPlayer ? Math.hypot(this.x - e.x, this.z - e.z) : Infinity;

      let botTarget: OfflineEnemy | null = null;
      this.enemies.forEach((other) => {
        if (!other.alive || other.id === e.id) return;
        const hostile = this.gameMode === "ffa" || (e.team && other.team && e.team !== other.team);
        if (!hostile) return;
        const d = Math.hypot(other.x - e.x, other.z - e.z);
        if (d < bestDist) {
          bestDist = d;
          tx = other.x;
          tz = other.z;
          targetIsPlayer = false;
          botTarget = other;
        }
      });

      if (!Number.isFinite(bestDist)) {
        e.action = "idle";
        e.isBlocking = false;
        return;
      }

      const arch = ENEMY_ARCHETYPES[e.kind] ?? ENEMY_ARCHETYPES.skirmisher;
      const atkSpec = ATTACK_SPECS[e.attackKind === "heavy" ? arch.heavyAttack : arch.primaryAttack];
      e.yaw = yawFromDelta(tx - e.x, tz - e.z);

      if (e.windupUntil > 0) {
        if (now >= e.windupUntil) {
          e.windupUntil = 0;
          e.attackEndsAt = now + 380;
          e.action = e.attackKind === "heavy" ? "attack_heavy" : "attack_light";
          e.telegraph = "";
          if (!e.hitApplied && bestDist <= arch.attackRange + 0.6) {
            e.hitApplied = true;
            if (targetIsPlayer) {
              this.applyHitToPlayer(atkSpec.hpDamage, atkSpec.postureDamage, e.attackKind === "heavy", e, now);
            } else if (botTarget) {
              this.damageEnemy(
                botTarget,
                atkSpec.hpDamage,
                atkSpec.postureDamage,
                e.attackKind === "heavy",
                e.id,
                e.name,
                now
              );
            }
          }
        }
        return;
      }

      if (now < e.attackEndsAt) return;

      if (bestDist > arch.attackRange * 0.88) {
        const dx = (tx - e.x) / Math.max(0.01, bestDist);
        const dz = (tz - e.z) / Math.max(0.01, bestDist);
        const clamped = clampToArena(
          e.x + dx * arch.moveSpeed * dtSec,
          e.z + dz * arch.moveSpeed * dtSec,
          ARENA.ENTITY_RADIUS,
          false,
          this.arenaMap
        );
        e.x = clamped.x;
        e.z = clamped.z;
        e.action = "chase";
        e.isBlocking = false;
      } else if (now >= e.attackCooldownUntil) {
        const isHeavy = Math.random() < 0.35;
        e.attackKind = isHeavy ? "heavy" : "light";
        e.telegraph = isHeavy ? "heavy" : "light";
        e.action = isHeavy ? "windup_heavy" : "windup_light";
        e.windupUntil = now + (isHeavy ? 620 : 420);
        e.attackCooldownUntil = now + (isHeavy ? 1850 : 1350);
        e.hitApplied = false;
        e.isBlocking = false;
      } else {
        if (now >= e.nextBlockDecisionAt) {
          e.nextBlockDecisionAt = now + 700 + Math.random() * 500;
          e.isBlocking = arch.canBlock && Math.random() < 0.35;
        }
        e.action = e.isBlocking ? "block" : "idle";
      }
    });
  }

  private applyHitToPlayer(dmg: number, postureDmg: number, heavy: boolean, attacker: OfflineEnemy, now: number): void {
    if (!this.alive) return;
    if (Math.abs(this.y - attacker.y) > 1.85) return;

    if (now < this.dodgeInvulnUntil) {
      this.cb.onCombatEvent({
        kind: "evade",
        x: this.x,
        y: this.y + 1.1,
        z: this.z,
        attackerId: attacker.id,
        attackerName: attacker.name,
        targetId: OFFLINE_SESSION_ID,
        targetName: this.name,
      });
      return;
    }

    let facingAttacker = false;
    if (this.isBlocking && now >= this.staggeredUntil) {
      const dx = attacker.x - this.x;
      const dz = attacker.z - this.z;
      const dist = Math.hypot(dx, dz);
      const fwd = forwardFromYaw(this.yaw);
      const dot = dist > 0.001 ? (dx / dist) * fwd.x + (dz / dist) * fwd.z : 1;
      facingAttacker = dot >= COMBAT.BLOCK_FACING_DOT;
    }

    if (facingAttacker) {
      const isDeflect = now - this.blockStartedAt <= COMBAT.DEFLECT_WINDOW_MS;
      if (isDeflect) {
        this.counterReadyUntil = now + COMBAT.COUNTER_WINDOW_MS;
        attacker.posture = Math.min(attacker.maxPosture, attacker.posture + 36);
        attacker.lastPostureHitAt = now;
        if (attacker.posture >= attacker.maxPosture) {
          attacker.staggeredUntil = now + COMBAT.STAGGER_DURATION_MS;
          attacker.posture = 0;
        }
        this.cb.onCombatEvent({
          kind: "deflect",
          x: this.x,
          y: 1.35,
          z: this.z,
          attackerId: attacker.id,
          attackerName: attacker.name,
          targetId: OFFLINE_SESSION_ID,
          targetName: this.name,
          heavy,
        });
        return;
      }
      this.posture = Math.min(this.maxPosture, this.posture + postureDmg);
      this.lastPostureHitAt = now;
      this.cb.onCombatEvent({
        kind: "block",
        x: this.x,
        y: 1.3,
        z: this.z,
        attackerId: attacker.id,
        targetId: OFFLINE_SESSION_ID,
      });
      if (this.posture >= this.maxPosture) {
        this.staggeredUntil = now + COMBAT.STAGGER_DURATION_MS;
        this.isBlocking = false;
        this.posture = 0;
        this.cb.onCombatEvent({
          kind: "stagger",
          x: this.x,
          y: 1.4,
          z: this.z,
          targetId: OFFLINE_SESSION_ID,
          targetName: this.name,
        });
      }
      return;
    }

    const ironMult = now < this.ironWillUntil ? COMBAT.IRON_WILL_DAMAGE_MULT : 1;
    const actualDmg = this.infiniteHealth ? 0 : Math.round(dmg * ironMult);
    this.hp = Math.max(0, this.hp - actualDmg);
    this.hurtUntil = now + 260;
    this.cb.onCombatEvent({
      kind: "hit",
      x: this.x,
      y: 1.3,
      z: this.z,
      attackerId: attacker.id,
      attackerName: attacker.name,
      targetId: OFFLINE_SESSION_ID,
      targetName: this.name,
      damage: actualDmg,
      heavy,
    });

    if (this.hp <= 0 && !this.infiniteHealth) {
      this.alive = false;
      this.deadAt = now;
      this.deaths += 1;
      this.activeAttack = null;
      this.isBlocking = false;
      this.isFlying = false;
      this.moveX = 0;
      this.moveZ = 0;
      this.vx = 0;
      this.vz = 0;
      this.cb.onCombatEvent({
        kind: "kill",
        x: this.x,
        y: 1.2,
        z: this.z,
        attackerId: attacker.id,
        attackerName: attacker.name,
        targetId: OFFLINE_SESSION_ID,
        targetName: this.name,
      });
    }
  }

  private stepModes(now: number, deltaMs: number): void {
    if (this.waveActive) {
      const living = [...this.enemies.values()].filter((e) => e.alive).length;
      if (this.waveQueue.length > 0 && living < this.waveMaxConcurrent && now >= this.nextWaveSpawnAt) {
        const next = this.waveQueue.shift();
        if (next) this.spawnEnemy(next, this.waveHpScale);
        this.nextWaveSpawnAt = now + COMBAT.WAVE_SPAWN_INTERVAL_MS;
      }
      if (this.waveQueue.length === 0 && living === 0) {
        this.waveActive = false;
        if (this.alive) {
          this.hp = Math.min(this.maxHp, this.hp + COMBAT.WAVE_CLEAR_HEAL_HP);
        }
        this.cb.onCombatEvent({
          kind: "wave_clear",
          x: 0,
          y: 2,
          z: 0,
          wave: this.wave,
          waveTitle: this.waveTitle,
        });
        if (!this.alive && this.respawnMode === "wave_end") this.revivePlayer();
      }
    }

    if (this.gameMode === "team_3v3" && this.teamMatchActive) {
      if (this.teamRoundActive) {
        const myTeam: TeamSide = this.team === "blue" ? "blue" : "red";
        const foeTeam: TeamSide = myTeam === "red" ? "blue" : "red";
        const myAlive =
          (this.alive ? 1 : 0) + [...this.enemies.values()].filter((e) => e.alive && e.team === myTeam).length;
        const foeAlive = [...this.enemies.values()].filter((e) => e.alive && e.team === foeTeam).length;
        if (myAlive === 0 || foeAlive === 0) {
          this.teamRoundActive = false;
          const winner: TeamSide | "draw" = myAlive > 0 ? myTeam : foeAlive > 0 ? foeTeam : "draw";
          this.teamRoundWinner = winner;
          if (winner === "red") this.teamRedScore += 1;
          else if (winner === "blue") this.teamBlueScore += 1;
          if (this.teamRedScore >= 3 || this.teamBlueScore >= 3 || this.teamRound >= 5) {
            this.teamMatchActive = false;
            this.teamMatchWinner =
              this.teamRedScore > this.teamBlueScore ? "red" : this.teamBlueScore > this.teamRedScore ? "blue" : "draw";
          } else {
            this.teamIntermissionUntil = now + 3200;
          }
        }
      } else if (this.teamIntermissionUntil > 0 && now >= this.teamIntermissionUntil) {
        this.teamIntermissionUntil = 0;
        this.startTeamRound();
      }
    }

    if (this.gameMode === "ffa" && !this.ffaWinnerName) {
      if (this.alive && Math.hypot(this.x, this.z) <= FFA_CONFIG.RING_RADIUS) {
        this.ffaZoneOwnerId = OFFLINE_SESSION_ID;
        this.ffaZoneMs += deltaMs;
        this.abilityReadyAt = Math.max(0, this.abilityReadyAt - deltaMs);
        this.ffaZoneProgress = Math.min(1, this.ffaZoneMs / FFA_CONFIG.RING_HOLD_MS);
        if (this.ffaZoneMs >= FFA_CONFIG.RING_HOLD_MS) {
          this.ffaZoneMs = 0;
          this.ffaZoneProgress = 0;
          this.ffaScore += 1;
        }
      } else {
        this.ffaZoneOwnerId = "";
        this.ffaZoneMs = 0;
        this.ffaZoneProgress = 0;
      }
      if (this.ffaScore >= FFA_CONFIG.TARGET_SCORE) {
        this.ffaWinnerName = this.name;
        this.enemies.clear();
        this.cb.onCombatEvent({
          kind: "ffa_win",
          x: 0,
          y: 2.5,
          z: 0,
          winnerName: this.name,
          score: FFA_CONFIG.TARGET_SCORE,
        });
      }
    }
  }

  private emitSnapshot(now: number): void {
    const player: PlayerSnapshot = {
      id: OFFLINE_SESSION_ID,
      name: this.name,
      slot: 0,
      team: this.team,
      skin: this.skin,
      selectedArt: this.selectedArt,
      combatArtCooldownMs: Math.max(0, (this.artReadyAt[this.selectedArt] ?? 0) - now),
      selectedAbility: this.selectedAbility,
      abilityCooldownMs: Math.max(0, this.abilityReadyAt - now),
      flightFuelMs: Math.round(this.flightFuelMs),
      isFlying: this.isFlying,
      lastMoveSeq: this.lastMoveSeq,
      velocityX: this.vx,
      velocityY: this.vy,
      velocityZ: this.vz,
      shockedMs: 0,
      ffaScore: this.ffaScore,
      infiniteHealth: this.infiniteHealth,
      pingMs: 0,
      x: this.x,
      y: this.y,
      z: this.z,
      yaw: this.yaw,
      moveAnim: this.moveAnim,
      hp: Math.round(this.hp),
      maxHp: this.maxHp,
      posture: Math.round(this.posture),
      maxPosture: this.maxPosture,
      action: !this.alive
        ? "dead"
        : this.activeAttack
          ? this.activeAttack.kind
          : now < this.itemAnimUntil
            ? this.itemAnimName
            : now < this.staggeredUntil
              ? "staggered"
              : now < this.dodgeUntil
                ? "dodge"
                : now < this.hurtUntil
                  ? "hurt"
                  : this.isBlocking
                    ? "block"
                    : this.isFlying && this.y > 0.25
                      ? "fly"
                      : this.y > 0.15
                        ? "jump"
                        : Math.hypot(this.moveX, this.moveZ) > 0.05 || Math.hypot(this.vx, this.vz) > 0.6
                          ? "move"
                          : "idle",
      isBlocking: this.isBlocking,
      alive: this.alive,
      respawnTimer: this.alive ? 0 : Math.max(0, Math.ceil((COMBAT.RESPAWN_DELAY_MS - (now - this.deadAt)) / 1000)),
      whirlwindCdMs: Math.max(0, this.whirlwindReadyAt - now),
      counterReadyMs: Math.max(0, this.counterReadyUntil - now),
      furyMs: Math.max(0, this.furyUntil - now),
      ironWillMs: Math.max(0, this.ironWillUntil - now),
      swiftFeetMs: Math.max(0, this.swiftFeetUntil - now),
      tonicMs: Math.max(0, this.tonicUntil - now),
      belt: this.belt.map((b) => ({ ...b })) as [BeltSlotSnapshot, BeltSlotSnapshot, BeltSlotSnapshot],
      kills: this.kills,
      pvpKills: this.pvpKills,
      deaths: this.deaths,
    };

    const enemies: EnemySnapshot[] = [...this.enemies.values()].map((e) => ({
      id: e.id,
      name: e.name,
      kind: e.kind,
      x: e.x,
      y: e.y,
      z: e.z,
      yaw: e.yaw,
      hp: e.hp,
      maxHp: e.maxHp,
      posture: e.posture,
      maxPosture: e.maxPosture,
      action: e.action,
      attackKind: e.attackKind,
      isBlocking: e.isBlocking,
      telegraph: e.telegraph,
      alive: e.alive,
      team: e.team,
      combatArt: e.combatArt,
      isBot: e.isBot,
    }));

    const pilums: PilumSnapshot[] = [...this.projectiles.values()].map((p) => ({
      id: p.id,
      kind: p.kind,
      ownerId: p.ownerId,
      x: p.x,
      y: p.y,
      z: p.z,
      vx: p.vx,
      vy: p.vy,
      vz: p.vz,
      yaw: p.yaw,
    }));

    const livingEnemies = enemies.filter((e) => e.alive).length;
    this.cb.onSnapshot({
      roomCode: "OFFLINE",
      hostSessionId: OFFLINE_SESSION_ID,
      respawnMode: this.respawnMode,
      arenaMap: this.arenaMap,
      gameMode: this.gameMode,
      teamFillBots: this.teamFillBots,
      teamMatchActive: this.teamMatchActive,
      teamRoundActive: this.teamRoundActive,
      teamRound: this.teamRound,
      teamMaxRounds: 5,
      teamRedScore: this.teamRedScore,
      teamBlueScore: this.teamBlueScore,
      teamRoundWinner: this.teamRoundWinner,
      teamMatchWinner: this.teamMatchWinner,
      teamIntermissionMs: this.teamIntermissionUntil > 0 ? Math.max(0, this.teamIntermissionUntil - now) : 0,
      bossTrial: this.bossTrial,
      bossTrialTitle: this.bossTrialTitle,
      ffaTargetScore: FFA_CONFIG.TARGET_SCORE,
      ffaZoneOwnerId: this.ffaZoneOwnerId,
      ffaZoneProgress: this.ffaZoneProgress,
      ffaWinnerName: this.ffaWinnerName,
      skeletonsDefeated: this.skeletonsDefeated,
      wave: this.wave,
      waveActive: this.waveActive,
      waveTitle: this.waveTitle,
      enemiesRemaining: this.waveQueue.length + livingEnemies,
      totalEnemiesInWave: this.totalEnemiesInWave,
      northGate: {
        open: this.gateOpen,
        openProgress: this.gateOpen ? 1 : 0,
        cooldownMs: Math.max(0, this.gateCooldownUntil - now),
        activations: this.gateActivations,
      },
      players: [player],
      enemies,
      pickups: [...this.pickups.values()],
      pilums,
    });
  }
}
