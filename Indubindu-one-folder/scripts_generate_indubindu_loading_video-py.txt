import os
import math
import requests
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from moviepy.editor import VideoClip

# =====================================================================
# ENGINE CONFIGURATION
# =====================================================================
VIDEO_WIDTH = 1920
VIDEO_HEIGHT = 1080
RENDER_SCALE = 2.0
RENDER_WIDTH = int(VIDEO_WIDTH * RENDER_SCALE)
RENDER_HEIGHT = int(VIDEO_HEIGHT * RENDER_SCALE)
FPS = 60
FONT_SIZE = 240
RENDER_FONT_SIZE = int(FONT_SIZE * RENDER_SCALE)
OUTPUT_FILENAME = "indubindu_loading.mp4"

# Brand Colors (RGBA)
BG_COLOR = (247, 230, 230, 255)  # #f7e6e6
FG_COLOR = (140, 33, 49, 255)    # #8c2131

# The word sequence. 'ı' is the dotless 'i'.
CHARS = ['I', 'n', 'd', 'u', 'b', 'ı', 'n', 'd', 'u']

# =====================================================================
# TIMELINE TIMINGS (Scaled to a 6s loop)
# Original base loop was 4500ms. Scaled to 6000ms after trimming the last second.
# =====================================================================
TIME_MULTIPLIER = 6000.0 / 4500.0

TIMINGS = {
    "TEXT_SLIDE_END": 600 * TIME_MULTIPLIER,      # Text stops sliding
    "BALL_ENTER": 800 * TIME_MULTIPLIER,          # Ball enters screen
    "BALL_HIT_D": 1200 * TIME_MULTIPLIER,         # Hits 'd'
    "BALL_HIT_N": 1450 * TIME_MULTIPLIER,         # Hits 'n'
    "BALL_HIT_I": 1700 * TIME_MULTIPLIER,         # Lands hovering over 'ı'
    "BALL_BOUNCE_1": 1850 * TIME_MULTIPLIER,      # Micro-bounce 1
    "BALL_BOUNCE_2": 1950 * TIME_MULTIPLIER,      # Micro-bounce 2
    "HOLD_END": 3400 * TIME_MULTIPLIER,           # Holds perfectly still
    "FADE_OUT_END": (3400 * TIME_MULTIPLIER) + 300, # Fades entirely to background in 300ms
}
LOOP_DURATION_MS = 6000
TOTAL_DURATION_SEC = LOOP_DURATION_MS / 1000.0

# =====================================================================
# UTILITIES & FONT MANAGER
# =====================================================================
FONT_FILENAME = "Montserrat-Black.ttf"

def download_font():
    """Ensures we have the exact typographic weight required."""
    if not os.path.exists(FONT_FILENAME):
        print("Downloading Montserrat-Black font...")
        url = "https://raw.githubusercontent.com/JulietaUla/Montserrat/master/fonts/ttf/Montserrat-Black.ttf"
        response = requests.get(url)
        with open(FONT_FILENAME, 'wb') as f:
            f.write(response.content)
        print("Font downloaded.")

def ease_out_cubic(x):
    return 1.0 - math.pow(1.0 - x, 3)

def ease_in_out_sine(x):
    return -(math.cos(math.pi * x) - 1.0) / 2.0

def get_parabola(p0, p1, arch_height, progress):
    """Calculates perfect parabolic trajectory between two points."""
    x = p0[0] + (p1[0] - p0[0]) * progress
    y_base = p0[1] + (p1[1] - p0[1]) * progress
    # Parabola goes UP (negative Y in graphics coordinates)
    y_curve = -4.0 * arch_height * progress * (1.0 - progress)
    return (x, y_base + y_curve)

# =====================================================================
# LAYOUT CALCULATOR
# =====================================================================
def compute_layout():
    """Computes exact pixel boundaries for typography."""
    font = ImageFont.truetype(FONT_FILENAME, RENDER_FONT_SIZE)
    letter_spacing = RENDER_FONT_SIZE * -0.04
    ball_radius = RENDER_FONT_SIZE * 0.12

    # Measure total width
    total_width = 0
    metrics_list = []
    
    for i, char in enumerate(CHARS):
        width = font.getlength(char)
        # getbbox with anchor 'ls' gives exact ink bounds relative to baseline
        bbox = font.getbbox(char, anchor="ls")
        ink_top_y = bbox[1] # Negative value representing height above baseline
        
        metrics_list.append({
            "char": char,
            "width": width,
            "ink_top_y": ink_top_y 
        })
        total_width += width
        if i < len(CHARS) - 1:
            total_width += letter_spacing

    # Center word on screen
    start_x = (RENDER_WIDTH / 2.0) - (total_width / 2.0)
    base_y = (RENDER_HEIGHT / 2.0) + (RENDER_FONT_SIZE * 0.35)

    layout = []
    current_x = start_x
    for i, metrics in enumerate(metrics_list):
        layout.append({
            "char": metrics["char"],
            "x": current_x,
            "center_x": current_x + (metrics["width"] / 2.0),
            "top_y": base_y + metrics["ink_top_y"]
        })
        current_x += metrics["width"] + letter_spacing

    return font, layout, ball_radius, base_y

# =====================================================================
# RENDER ENGINE
# =====================================================================
def build_frame_generator():
    """Returns a function that generates frames for moviepy."""
    font, layout, ball_radius, base_y = compute_layout()
    
    # Pre-fetch key physics targets
    char_d = layout[7]  # Second 'd'
    char_n = layout[6]  # Second 'n'
    char_i = layout[5]  # Dotless 'ı'

    visual_gap = RENDER_FONT_SIZE * 0.055

    # Target Coordinates for Ball Bottom Center
    p0 = (RENDER_WIDTH + ball_radius * 4, char_d["top_y"] - RENDER_FONT_SIZE * 2)
    p1 = (char_d["center_x"], char_d["top_y"] - ball_radius)
    p2 = (char_n["center_x"], char_n["top_y"] - ball_radius)
    p3 = (char_i["center_x"], char_i["top_y"] - ball_radius - visual_gap)

    def make_frame(t):
        ms = t * 1000.0
        
        # 1. Base Background (Solid)
        bg = Image.new('RGBA', (RENDER_WIDTH, RENDER_HEIGHT), BG_COLOR)
        
        # 2. Transparent Overlay for Fading Graphics
        overlay = Image.new('RGBA', (RENDER_WIDTH, RENDER_HEIGHT), (0, 0, 0, 0))
        draw = ImageDraw.Draw(overlay)

        # Global Alpha Calculation
        alpha = 1.0
        if TIMINGS["HOLD_END"] < ms <= TIMINGS["FADE_OUT_END"]:
            fade_p = (ms - TIMINGS["HOLD_END"]) / (TIMINGS["FADE_OUT_END"] - TIMINGS["HOLD_END"])
            alpha = max(0.0, 1.0 - ease_in_out_sine(fade_p))
        elif ms > TIMINGS["FADE_OUT_END"]:
            alpha = 0.0

        if alpha > 0.0:
            # Text Sliding Offset
            text_offset_x = 0
            if ms < TIMINGS["TEXT_SLIDE_END"]:
                slide_p = ms / TIMINGS["TEXT_SLIDE_END"]
                text_offset_x = -RENDER_WIDTH * (1.0 - ease_out_cubic(slide_p))

            # Render Text
            for item in layout:
                draw.text(
                    (item["x"] + text_offset_x, base_y), 
                    item["char"], 
                    font=font, 
                    fill=FG_COLOR, 
                    anchor="ls"
                )

            # Render Ball Physics
            if ms >= TIMINGS["BALL_ENTER"]:
                ball_pos = None
                
                # Segment 1: Fly in to 'd'
                if ms < TIMINGS["BALL_HIT_D"]:
                    p = (ms - TIMINGS["BALL_ENTER"]) / (TIMINGS["BALL_HIT_D"] - TIMINGS["BALL_ENTER"])
                    ball_pos = get_parabola(p0, p1, FONT_SIZE * 1.5, p)
                
                # Segment 2: Jump 'd' to 'n'
                elif ms < TIMINGS["BALL_HIT_N"]:
                    p = (ms - TIMINGS["BALL_HIT_D"]) / (TIMINGS["BALL_HIT_N"] - TIMINGS["BALL_HIT_D"])
                    ball_pos = get_parabola(p1, p2, FONT_SIZE * 0.8, p)
                
                # Segment 3: Jump 'n' to hover above 'ı'
                elif ms < TIMINGS["BALL_HIT_I"]:
                    p = (ms - TIMINGS["BALL_HIT_N"]) / (TIMINGS["BALL_HIT_I"] - TIMINGS["BALL_HIT_N"])
                    ball_pos = get_parabola(p2, p3, FONT_SIZE * 0.5, p)
                
                # Segment 4: First micro bounce
                elif ms < TIMINGS["BALL_BOUNCE_1"]:
                    p = (ms - TIMINGS["BALL_HIT_I"]) / (TIMINGS["BALL_BOUNCE_1"] - TIMINGS["BALL_HIT_I"])
                    ball_pos = get_parabola(p3, p3, FONT_SIZE * 0.25, p)
                
                # Segment 5: Second micro bounce
                elif ms < TIMINGS["BALL_BOUNCE_2"]:
                    p = (ms - TIMINGS["BALL_BOUNCE_1"]) / (TIMINGS["BALL_BOUNCE_2"] - TIMINGS["BALL_BOUNCE_1"])
                    ball_pos = get_parabola(p3, p3, FONT_SIZE * 0.08, p)
                
                # Segment 6: Settled
                else:
                    ball_pos = p3

                # Draw the Ball perfectly
                if ball_pos:
                    bx, by = ball_pos
                    draw.ellipse(
                        [bx - ball_radius, by - ball_radius, bx + ball_radius, by + ball_radius],
                        fill=FG_COLOR
                    )

            # Apply Alpha Fade to the entire overlay
            if alpha < 1.0:
                r, g, b, a_chan = overlay.split()
                # Multiply alpha channel
                a_chan = a_chan.point(lambda p: int(p * alpha))
                overlay = Image.merge('RGBA', (r, g, b, a_chan))

        # Composite and return numpy array required by moviepy
        final_frame = Image.alpha_composite(bg, overlay)
        final_frame = final_frame.resize((VIDEO_WIDTH, VIDEO_HEIGHT), Image.Resampling.LANCZOS)
        return np.array(final_frame.convert('RGB'))

    return make_frame

# =====================================================================
# MAIN EXECUTION
# =====================================================================
if __name__ == "__main__":
    download_font()
    print("Engine configured. Starting render process...")
    
    # Generate the frame generator function
    make_frame = build_frame_generator()
    
    # Create the Video Clip
    clip = VideoClip(make_frame, duration=TOTAL_DURATION_SEC)
    
    # Write to MP4 at 60 FPS
    # Using libx264 ensures standard Android / Web compatibility
    clip.write_videofile(
        OUTPUT_FILENAME, 
        fps=FPS, 
        codec="libx264", 
        audio=False,
        preset="slow",       # Highest quality compression logic
        bitrate="5000k",     # Ultra crisp 1080p
        threads=4
    )
    
    print(f"\nSuccess! Perfect 60fps video saved as: {OUTPUT_FILENAME}")