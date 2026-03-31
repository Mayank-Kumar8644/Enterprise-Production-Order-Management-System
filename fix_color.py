import cv2
import numpy as np
import os
import glob

# #F7E6E6 is RGB (247, 230, 230) -> BGR (230, 230, 247)
target_bgr = (230, 230, 247)

os.makedirs('frames', exist_ok=True)
os.system('ffmpeg -y -i Indubindu.mp4 frames/frame-%03d.png')

for file in glob.glob('frames/*.png'):
    img = cv2.imread(file)
    # The background is the color at (0,0)
    bg_color = img[0, 0]
    
    # Create mask of pixels very close to the background color
    diff = np.abs(img.astype(np.int16) - bg_color.astype(np.int16))
    mask = np.sum(diff, axis=2) < 30
    
    # Replace those pixels with exact target BGR
    img[mask] = target_bgr
    
    cv2.imwrite(file, img)

os.system('ffmpeg -y -framerate 30 -i frames/frame-%03d.png -c:v libwebp -lossless 0 -q:v 80 -loop 0 app/assets/Indubindu.webp')
print("Done")
