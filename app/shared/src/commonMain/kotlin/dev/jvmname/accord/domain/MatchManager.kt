package dev.jvmname.accord.domain

import dev.jvmname.accord.network.CompetitorColor
import dev.jvmname.accord.network.Match
import dev.jvmname.accord.network.MatchId
import dev.jvmname.accord.network.NetworkResult
import kotlinx.coroutines.flow.Flow

/** The current match: its cached state and the commands that change it. [NetworkMatchManager] is the app's; tests use a fake. */
interface MatchManager {
    fun observeCurrentMatch(): Flow<Match?>

    /** Merges [match] into the cached match (see `Match.merge`). */
    fun updateCache(match: Match)

    suspend fun createMatch(matCode: String, redCompetitor: String, blueCompetitor: String): NetworkResult<Match>
    suspend fun getMatch(matchId: MatchId, useCache: Boolean = true): NetworkResult<Match>
    suspend fun startMatch(): NetworkResult<Match>
    suspend fun endMatch(): NetworkResult<Match>
    suspend fun startRound(): NetworkResult<Match>
    suspend fun endRound(matchId: MatchId): NetworkResult<Match>
    suspend fun patchRoundResult(matchId: MatchId, winner: Competitor?, stoppage: Boolean): NetworkResult<Match>
    suspend fun pauseRound(matchId: MatchId): NetworkResult<Match>
    suspend fun resumeRound(matchId: MatchId): NetworkResult<Match>
    suspend fun startRidingTimeVote(matchId: MatchId, competitor: CompetitorColor): NetworkResult<Match>
    suspend fun endRidingTimeVote(matchId: MatchId, competitor: CompetitorColor): NetworkResult<Match>
}
