package com.example.wearbridge.bluetooth

import org.junit.Assert.*
import org.junit.Test

class PlayerInputTest {
    @Test fun turnsSendOneCommandAtATime() {
        assertEquals(MediaCommand.LOUDER, PlayerInput.crown(-1f, 0, 1000, false))
        assertEquals(MediaCommand.QUIETER, PlayerInput.crown(1f, 1000, 1130, false))
        assertNull(PlayerInput.crown(-2f, 1000, 1129, false))
        assertNull(PlayerInput.crown(1f, 0, 500, true))
        assertNull(PlayerInput.crown(0f, 0, 500, false))
        assertNull(PlayerInput.crown(Float.NaN, 0, 500, false))
    }

    @Test fun parsePlaybackStateAndVolume() {
        assertEquals(true, PlayerInput.playing("1,1.000,197.26"))
        assertEquals(false, PlayerInput.playing("0,0.000,17.26"))
        assertNull(PlayerInput.playing(""))
        assertNull(PlayerInput.playing("4,0,0"))
        assertEquals(0.625f, PlayerInput.volume("0.625"))
        assertEquals(0f, PlayerInput.volume("0.000"))
        assertNull(PlayerInput.volume("1.04"))
        assertNull(PlayerInput.volume("NaN"))
    }
}
