import { useCallback, useEffect, useRef, useState } from 'react'
import type { GameState, Player, ScoreDescriptor, TokenDelta } from './types'
import type { ExpansionId } from './expansions'
import { applyAction, type GameAction } from './game/reducer'
import { useRoom } from './useRoom'
import { useClub } from './useClub'
import { loadGame, saveGame, saveRoomCache, uid } from './storage'

export type { RoomInfo } from './useRoom'

export function useGame() {
  const [state, setState] = useState<GameState>(() => loadGame())

  // Mirror the displayed state into a ref so useRoom's getState() always reads
  // the latest value at call time (for seeding a new room and for the join
  // placeholder base) without re-binding callbacks — no stale closures.
  const stateRef = useRef(state)
  stateRef.current = state

  // The multiplayer-room concern. It drives the displayed state through the
  // getState/setDisplayed pair below; `room.room` is null for solo play.
  const room = useRoom({ getState: () => stateRef.current, setDisplayed: setState })

  const club = useClub()
  const [finishSaving, setFinishSaving] = useState(false)
  const [finishError, setFinishError] = useState(false)

  // Skip persisting on the very first render: `state` was just hydrated from
  // storage, so writing it straight back is redundant. After that, branch on
  // mode — room games persist to a per-room cache, solo games to the solo key —
  // so the two survive a reload independently and never clobber each other.
  const hydrated = useRef(false)
  useEffect(() => {
    if (!hydrated.current) { hydrated.current = true; return }
    if (room.room) saveRoomCache(room.room.code, state)
    else saveGame(state)
  }, [state, room.room])

  // Single dispatch seam. In a room, useRoom applies the action optimistically,
  // paints it, and sends it over the socket (returning true). Solo, reduce
  // locally exactly as before.
  const dispatch = useCallback((action: GameAction) => {
    if (!room.dispatchInRoom(action)) setState((s) => applyAction(s, action))
  }, [room.dispatchInRoom])

  const addPlayer = useCallback((name: string, color: string, rosterId?: string) =>
    dispatch({ type: 'addPlayer', id: uid(), name, color, rosterId }), [dispatch])

  const updatePlayer = useCallback((id: string, patch: Partial<Pick<Player, 'name' | 'color'>>) =>
    dispatch({ type: 'updatePlayer', id, patch }), [dispatch])

  const removePlayer = useCallback((id: string) =>
    dispatch({ type: 'removePlayer', id }), [dispatch])

  const startGame = useCallback(() => {
    // Bind the game to the active club only when this device may finish it:
    // solo always, or the room host. A non-host start leaves the game unbound.
    const clubCode = room.room && !room.room.isHost ? undefined : club.club?.code
    dispatch({ type: 'startGame', gameId: uid(), clubCode })
  }, [dispatch, room.room, club.club])
  const editPlayers = useCallback(() => dispatch({ type: 'editPlayers' }), [dispatch])
  const setExpansion = useCallback((id: ExpansionId, on: boolean) =>
    dispatch({ type: 'setExpansion', expansion: id, on }), [dispatch])
  const setEndgame = useCallback((on: boolean) =>
    dispatch({ type: 'setEndgame', on }), [dispatch])

  const addScore = useCallback((playerId: string, amount: number, desc: ScoreDescriptor) => {
    if (!Number.isFinite(amount) || amount === 0) return
    dispatch({ type: 'addScore', id: uid(), playerId, amount, desc, timestamp: Date.now() })
  }, [dispatch])

  const recordTokens = useCallback((playerId: string, delta: TokenDelta) =>
    dispatch({ type: 'recordTokens', id: uid(), playerId, delta, timestamp: Date.now() }), [dispatch])

  const scoreTradeGoods = useCallback(() =>
    dispatch({ type: 'scoreTradeGoods', id: uid(), timestamp: Date.now() }), [dispatch])

  const scoreGoldIngots = useCallback(() =>
    dispatch({ type: 'scoreGoldIngots', id: uid(), timestamp: Date.now() }), [dispatch])

  /** The Tower: `payerId` buys a captured follower back from `captorId`. The
   *  reducer refuses the pair it cannot honour (same player, under 3 points). */
  const ransom = useCallback((payerId: string, captorId: string) =>
    dispatch({ type: 'ransom', id: uid(), payerId, captorId, timestamp: Date.now() }), [dispatch])

  const cancelEntry = useCallback((entryId: string, cancelled: boolean) =>
    dispatch({ type: 'setEntryCancelled', entryId, cancelled }), [dispatch])

  const copyEntry = useCallback((entryId: string, targetIds: string[]) =>
    dispatch({ type: 'copyEntry', id: uid(), entryId, targetIds, timestamp: Date.now() }), [dispatch])

  const resetScores = useCallback(() => dispatch({ type: 'resetScores' }), [dispatch])
  const newGame = useCallback(() => dispatch({ type: 'newGame' }), [dispatch])

  // The Messengers (📜). `earnMessage` is dispatched by useMessageAlerts when a
  // client detects an in-play message; `resolveMessages`/`dismissMessage` back
  // the badge tap and the ✕. All sync through the room like any other action.
  const earnMessage = useCallback((playerId: string) =>
    dispatch({ type: 'earnMessage', playerId }), [dispatch])
  const dismissMessage = useCallback((playerId: string) =>
    dispatch({ type: 'dismissMessage', playerId }), [dispatch])
  const resolveMessages = useCallback(() =>
    dispatch({ type: 'resolveMessages' }), [dispatch])

  // Finish-game orchestration: dispatch the synced `finishGame` action (all
  // clients apply it), then have this client POST the pre-finish standings to
  // the club API. `runFinishSave` is idempotent by gameId, so `retryFinish`
  // can safely re-run it against the latest state after a failure.
  const runFinishSave = useCallback(async (snapshot: GameState) => {
    setFinishSaving(true); setFinishError(false)
    const ok = await club.recordFinish(snapshot)
    setFinishSaving(false); setFinishError(!ok)
  }, [club])

  const finishGame = useCallback(() => {
    const snapshot = stateRef.current
    dispatch({ type: 'finishGame', at: Date.now() })
    void runFinishSave(snapshot)
  }, [dispatch, runFinishSave])

  const retryFinish = useCallback(() => { void runFinishSave(stateRef.current) }, [runFinishSave])

  return {
    state,
    room: room.room,
    syncEpoch: room.syncEpoch,
    createRoom: room.createRoom,
    joinRoom: room.joinRoom,
    leaveRoom: room.leaveRoom,
    addPlayer, updatePlayer, removePlayer, startGame, editPlayers,
    setExpansion, setEndgame, addScore, recordTokens, scoreTradeGoods, scoreGoldIngots, ransom,
    cancelEntry, copyEntry, resetScores, newGame,
    earnMessage, dismissMessage, resolveMessages,
    // Clubs
    club: club.club,
    clubBusy: club.busy,
    clubError: club.error,
    clearClubError: club.clearError,
    leaderboard: club.leaderboard,
    createClub: club.createClub,
    joinClub: club.joinClub,
    leaveClub: club.leaveClub,
    refreshClub: club.refresh,
    renamePlayer: club.renamePlayer,
    deletePlayer: club.deletePlayer,
    rotateClubToken: club.rotateToken,
    voiceCredential: club.voiceCredential,
    finishGame, finishSaving, finishError, retryFinish,
  }
}
