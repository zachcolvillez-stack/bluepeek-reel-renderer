"""Score the recorded website itself, before compositing it into the room."""
def strongest_section(samples, fps, frames):
    # Each entry describes one quarter-second. Break on a sustained blank,
    # including low-contrast grey backgrounds whose noise crosses histogram bins.
    runs=[]
    start=0
    empty=0
    for i,(bars,blank,busy,contrast) in enumerate(samples):
        if blank>.92 or busy<.035 or contrast<12 or bars>.63:
            empty+=1
            if empty>=3:
                if empty==3:
                    runs.append((start,i-2))
                start=i+1
        else:
            empty=0
    runs.append((start,len(samples)))
    allowed=[]
    for a,b in runs:
        while a<b and (samples[a][1]>.85 or samples[a][2]<.07): a+=1
        while b>a and (samples[b-1][1]>.88 or samples[b-1][2]<.05): b-=1
        if (b-a)<24:continue
        score=sum(1 for bars,blank,busy,contrast in samples[a:b] if bars<.4 and blank<.83 and busy>.09 and contrast>20)
        if score/(b-a)>=.60:allowed.append((score,a,b))
    if not allowed:raise RuntimeError("No clean six-second section")
    _,a,b=max(allowed)
    return round(a*fps/4),min(frames,round(b*fps/4))
