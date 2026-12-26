package ai.omniaura.ditto.wear

import androidx.annotation.DrawableRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.ScalingLazyListScope
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.foundation.pager.HorizontalPager
import androidx.wear.compose.foundation.pager.PagerDefaults
import androidx.wear.compose.foundation.pager.PagerState
import androidx.wear.compose.foundation.pager.rememberPagerState
import androidx.wear.compose.foundation.rotary.RotaryScrollableDefaults
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.Icon
import androidx.wear.compose.material3.ListHeader
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text
import kotlinx.coroutines.flow.drop
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

/**
 * The dial. Agents sit on an arc around the watch: turning the crown or swiping
 * brings the next one to the front, and the two buttons act on whoever is there.
 */
@Composable
fun HomeScreen(
    state: HomeState,
    onSelect: (Agent) -> Unit,
    onSpaces: () -> Unit,
    onAgents: () -> Unit,
    onTalk: () -> Unit,
    onLive: () -> Unit,
    onRetry: () -> Unit,
) = ScreenScaffold {
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val side = maxWidth
        // A new list starts a new dial, already turned to the chosen agent.
        key(state.space, state.agents, state.turns) {
            val start = remember { state.agents.indexOfFirst { it.id == state.agent.id }.coerceAtLeast(0) }
            Dial(state.agents, start, side, onSelect, onAgents)
        }

        val failed = state.problem != null && !state.loading
        SpaceName(
            if (failed) stringResource(R.string.try_again) else state.space.displayName(),
            action = stringResource(if (failed) R.string.try_again else R.string.spaces),
            onClick = if (failed) onRetry else onSpaces,
            Modifier.align(Alignment.TopCenter).padding(top = side * 0.105f).widthIn(max = side * 0.64f),
        )

        val name = state.agent.displayName()
        Text(
            name,
            Modifier.align(Alignment.TopCenter).padding(top = side * 0.55f).widthIn(max = side * 0.74f),
            style = MaterialTheme.typography.titleMedium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )

        Row(
            Modifier.align(Alignment.TopCenter).padding(top = side * 0.675f),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            val size = side * 0.255f
            RoundAction(
                R.drawable.ic_mic, stringResource(R.string.talk), stringResource(R.string.talk_to, name), size,
                container = MaterialTheme.colorScheme.surfaceContainer, content = Color.White, onClick = onTalk,
            )
            if (state.space.canCall) RoundAction(
                R.drawable.ic_live, stringResource(R.string.live), stringResource(R.string.call_agent, name), size,
                container = state.agent.look.color.head, content = OnPixel, onClick = onLive,
            )
        }
    }
}

@Composable
private fun Dial(agents: List<Agent>, start: Int, side: Dp, onSelect: (Agent) -> Unit, onAgents: () -> Unit) {
    val pager = rememberPagerState(initialPage = start) { agents.size }
    val select by rememberUpdatedState(onSelect)
    LaunchedEffect(pager) {
        // The first value is where the dial already was.
        snapshotFlow { pager.currentPage }.drop(1).collect { select(agents[it]) }
    }
    // Only the ones near the front can be seen, however long the list is.
    for (index in (pager.currentPage - 2)..(pager.currentPage + 2)) {
        val agent = agents.getOrNull(index) ?: continue
        key(agent.id) { DialPixel(agent.look, index, pager, side, front = index == pager.currentPage) }
    }
    val openList = stringResource(R.string.agents)
    HorizontalPager(
        state = pager,
        modifier = Modifier.fillMaxWidth().padding(top = side * 0.21f).size(side, side * 0.44f),
        // A short flick on a small screen is still meant to turn the dial.
        flingBehavior = PagerDefaults.snapFlingBehavior(pager, snapPositionalThreshold = 0.2f),
        rotaryScrollableBehavior = RotaryScrollableDefaults.snapBehavior(pager),
    ) { page ->
        val name = agents[page].displayName()
        Box(
            Modifier
                .fillMaxSize()
                .clickable(remember { MutableInteractionSource() }, indication = null, onClickLabel = openList, onClick = onAgents)
                .semantics { contentDescription = name },
        )
    }
}

@Composable
private fun DialPixel(look: PixelLook, index: Int, pager: PagerState, side: Dp, front: Boolean) = Pixel(
    look,
    Modifier
        .size(side * 0.37f)
        .offset(x = side * 0.315f, y = side * 0.18f)
        // Turning the dial only moves this layer. Nothing is composed or drawn again.
        .graphicsLayer {
            val away = index - pager.currentPage - pager.currentPageOffsetFraction
            val angle = Math.toRadians(away * STEP_DEGREES).toFloat()
            val radius = side.toPx() * 0.40f
            translationX = sin(angle) * radius
            // Flatter than a circle, to stay clear of the name.
            translationY = (1 - cos(angle)) * radius * 0.4f
            val shrink = 1f - 0.5f * abs(away).coerceAtMost(1f)
            scaleX = shrink
            scaleY = shrink
            alpha = (1f - 0.5f * abs(away)).coerceIn(0f, 1f)
        }
        .clearAndSetSemantics { },
    alive = front,
)

private const val STEP_DEGREES = 58.0

@Composable
private fun SpaceName(name: String, action: String, onClick: () -> Unit, modifier: Modifier) {
    Row(
        modifier
            .clickable(remember { MutableInteractionSource() }, indication = null, onClickLabel = action, onClick = onClick)
            .padding(horizontal = 4.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            name,
            Modifier.weight(1f, fill = false),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.labelSmall,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Icon(
            painterResource(R.drawable.ic_chevron_down), null, Modifier.size(12.dp),
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
fun RoundAction(
    @DrawableRes icon: Int,
    label: String?,
    description: String,
    size: Dp,
    container: Color,
    content: Color,
    onClick: () -> Unit,
) {
    Button(
        onClick = onClick,
        modifier = Modifier.size(size).clearAndSetSemanticsLabel(description, onClick),
        colors = ButtonDefaults.buttonColors(containerColor = container, contentColor = content),
        contentPadding = PaddingValues(0.dp),
    ) {
        Column(
            Modifier.fillMaxSize(),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Icon(painterResource(icon), null, Modifier.size(size * 0.4f), tint = content)
            if (label != null) Text(label, color = content, style = MaterialTheme.typography.labelSmall)
        }
    }
}

/** Reads a button as what it does, not as the short label on it. */
private fun Modifier.clearAndSetSemanticsLabel(description: String, onClick: () -> Unit) = clearAndSetSemantics {
    contentDescription = description
    role = Role.Button
    this.onClick { onClick(); true }
}

@Composable
fun SpacesScreen(state: HomeState, onOpen: (Space) -> Unit, onSignOut: () -> Unit) = PickList(
    title = stringResource(R.string.spaces),
    selected = state.spaces.indexOf(state.space),
) {
    items(state.spaces.size) { index ->
        val space = state.spaces[index]
        PickRow(
            name = space.displayName(),
            detail = space.organization,
            selected = space == state.space,
            onClick = { onOpen(space) },
        )
    }
    item { SmallButton(R.string.sign_out, onSignOut) }
}

@Composable
fun AgentsScreen(state: HomeState, onOpen: (Agent) -> Unit) = PickList(
    title = state.space.displayName(),
    selected = state.agents.indexOf(state.agent),
) {
    items(state.agents.size) { index ->
        val agent = state.agents[index]
        PickRow(
            name = agent.displayName(),
            detail = null,
            selected = agent == state.agent,
            icon = { Pixel(agent.look, Modifier.size(34.dp)) },
            onClick = { onOpen(agent) },
        )
    }
}

@Composable
private fun PickList(title: String, selected: Int, rows: ScalingLazyListScope.() -> Unit) {
    // The header is item 0.
    val list = rememberScalingLazyListState(initialCenterItemIndex = selected.coerceAtLeast(0) + 1)
    ScreenScaffold(scrollState = list) { padding ->
        ScalingLazyColumn(Modifier.fillMaxSize(), list, contentPadding = padding) {
            item { ListHeader { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) } }
            rows()
        }
    }
}

@Composable
private fun PickRow(
    name: String,
    detail: String?,
    selected: Boolean,
    icon: (@Composable () -> Unit)? = null,
    onClick: () -> Unit,
) {
    Button(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth(),
        colors = if (selected) ButtonDefaults.buttonColors() else ButtonDefaults.filledTonalButtonColors(),
        icon = icon?.let { { it() } },
        secondaryLabel = detail?.let { { Text(it, maxLines = 1, overflow = TextOverflow.Ellipsis) } },
        label = { Text(name, maxLines = 2, overflow = TextOverflow.Ellipsis) },
    )
}
