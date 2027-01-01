package dev.jvmname.accord.ui.join

import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ButtonGroupDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalToggleButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.ToggleButtonSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.util.fastForEachIndexed
import com.slack.circuit.codegen.annotations.CircuitInject
import com.slack.circuit.overlay.OverlayEffect
import com.slack.circuitx.overlays.BottomSheetOverlay
import dev.jvmname.accord.domain.codes.RealEmojiMatCodeUseCase
import dev.jvmname.accord.ui.common.StandardScaffold
import dev.jvmname.accord.ui.theme.AccordTheme
import dev.zacsweers.metro.AppScope

@[Composable CircuitInject(JoinMatScreen::class, AppScope::class)]
fun JoinMatContent(state: JoinMatState, modifier: Modifier = Modifier) {
    StandardScaffold(
        title = "Join Mat",
        onBackClick = { state.eventSink(JoinMatEvent.Back) },
        modifier = modifier.fillMaxSize(),
    ) { padding ->
        state.error?.let { error ->
            OverlayEffect(state.error) {
                show(BottomSheetOverlay(model = Unit, onDismiss = {}) { _, _ ->
                    Column(modifier = Modifier.fillMaxWidth().padding(16.dp)) {
                        Text(
                            "Error joining mat",
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(bottom = 12.dp),
                        )
                        Text(
                            error, style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }

                })
            }
        }

        Column(
            modifier = Modifier
                .padding(padding)
                .padding(16.dp)
                .fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            val nameState = rememberTextFieldState()
            Text("Select the two emoji codes:", style = MaterialTheme.typography.bodyMedium)
            EmojiCodeRow(
                emoji = state.emoji,
                selected = state.emojiCode,
                onToggle = { state.eventSink(JoinMatEvent.OnEmojiToggled(it)) },
                modifier = Modifier.align(Alignment.CenterHorizontally),
            )

            OutlinedTextField(
                state = nameState,
                label = { Text("Your Name") },
                placeholder = { Text("e.g. Jane") },
                keyboardOptions = KeyboardOptions(
                    capitalization = KeyboardCapitalization.Words,
                    imeAction = ImeAction.Done
                ),
                modifier = Modifier.fillMaxWidth(),
            )

            Button(
                onClick = {
                    state.eventSink(
                        JoinMatEvent.OnJoinCodeEntered(name = nameState.text.toString())
                    )
                },
                modifier = Modifier.fillMaxWidth(),
                enabled = state.validCode,
            ) {
                if (state.loading) {
                    CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                } else {
                    Text("Join")
                }
            }
        }
    }
}

@Composable
private fun EmojiCodeRow(
    emoji: List<String>,
    selected: Set<String>,
    onToggle: (emoji: String) -> Unit,
    modifier: Modifier = Modifier
) {
    val interactionSources = remember(emoji.size) { List(emoji.size) { MutableInteractionSource() } }
    FlowRow(
        horizontalArrangement = ButtonGroupDefaults.HorizontalArrangement,
        verticalArrangement = Arrangement.spacedBy(8.dp),
        maxItemsInEachRow = 3,
        modifier = modifier
    ) {
        emoji.fastForEachIndexed { i, emojiWord ->
            val contentPadding = ButtonDefaults.MediumContentPadding
            FilledTonalToggleButton(
                checked = emojiWord in selected,
                onCheckedChange = { onToggle(emojiWord) },
                buttonSize = ToggleButtonSize.Medium,
                contentPadding = contentPadding,
                interactionSource = interactionSources[i],
            ) {
                Text(
                    text = emojiWord,
                    style = MaterialTheme.typography.displayMedium
                )
            }
        }
    }
}

@Preview
@Preview(device = "spec:width=1429dp,height=857dp,dpi=224,isRound=false,orientation=landscape")
@Composable
private fun JoinMatContentPreview() {
    AccordTheme {
        JoinMatContent(
            JoinMatState(
                emoji = RealEmojiMatCodeUseCase().emoji,
                emojiCode = setOf("🍌", "🚀"),
                validCode = true,
                eventSink = {},
            ),
        )
    }
}
