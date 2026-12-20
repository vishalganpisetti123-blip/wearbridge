package com.example.wearbridge.presentation.theme

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.wear.compose.material.Colors
import androidx.wear.compose.material.MaterialTheme

@Composable
fun WearbridgeTheme(
    content: @Composable () -> Unit
) {
    MaterialTheme(
        colors = Colors(
            primary = Color(0xFFF5F5F7),
            onPrimary = Color(0xFF101011),
            secondary = Color(0xFFD2D2D7),
            surface = Color(0xFF232325),
            background = Color(0xFF000000),
        ),
        content = content
    )
}