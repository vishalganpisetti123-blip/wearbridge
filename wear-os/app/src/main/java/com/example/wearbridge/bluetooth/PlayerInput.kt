package com.example.wearbridge.bluetooth

internal object PlayerInput {
    fun playing(value: String): Boolean? = when (value.substringBefore(',')) {
        "0" -> false
        "1", "2", "3" -> true
        else -> null
    }

    fun volume(value: String): Float? = value.toFloatOrNull()?.takeIf { it in 0f..1f }

    // Wear OS reports clockwise motion as a negative AXIS_SCROLL value.
    fun crown(delta: Float, last: Long, time: Long, busy: Boolean): MediaCommand? {
        if (busy || time - last < 130 || !delta.isFinite() || delta == 0f) return null
        return if (delta < 0f) MediaCommand.LOUDER else MediaCommand.QUIETER
    }
}
