package dev.jvmname.accord.domain.codes

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import co.touchlab.kermit.Logger
import dev.jvmname.accord.network.MatCode
import dev.zacsweers.metro.AppScope
import dev.zacsweers.metro.ContributesBinding
import dev.zacsweers.metro.SingleIn
import kotlinx.serialization.Serializable
import kotlin.jvm.JvmInline

@Stable
interface EmojiMatCodeUseCase {
    val emoji: List<String>

    /** Used to render emoji to the user */
    fun toEmoji(matCode: MatCode): EmojiString

    /** Convert a "rendered" emoji to text format */
    fun toStringCode(string: EmojiString): String
}

@[JvmInline Serializable Immutable]
value class EmojiString(val emoji: List<String>)

@[SingleIn(AppScope::class) ContributesBinding(AppScope::class)]
class RealEmojiMatCodeUseCase() : EmojiMatCodeUseCase {
    companion object {
        /** Same names and order as server/src/domain/matCode.ts. */
        private val WORD_TO_EMOJI: Map<String, String> = mapOf(
            "banana" to "🍌",
            "whale" to "🐳",
            "octopus" to "🐙",
            "rocket" to "🚀",
            "donut" to "🍩",
            "dice" to "🎲",
        ).withDefault {
            Logger.w { "unknown emoji code: $it" }
            ""
        }
        private val EMOJI_TO_WORD: Map<String, String> =
            WORD_TO_EMOJI.entries.associate { [k, v] -> v to k }

        private val SPLIT = Regex("\\.")
    }

    override val emoji: List<String> = EMOJI_TO_WORD.keys.toList()

    override fun toEmoji(matCode: MatCode): EmojiString {
        return SPLIT.split(matCode.code)
            .map { WORD_TO_EMOJI.getValue(it) }
            .let { EmojiString(it) }
    }

    override fun toStringCode(string: EmojiString): String {
        return string.emoji.joinToString(separator = ".") {
            EMOJI_TO_WORD.getValue(it)
        }
    }
}