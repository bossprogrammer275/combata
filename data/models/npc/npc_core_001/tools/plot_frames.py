import json, sys, numpy as np, matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
from matplotlib.patches import Rectangle
src,dst,xl,yl=sys.argv[1],sys.argv[2],sys.argv[3].split(','),sys.argv[4].split(',')
d=json.load(open(src)); fr=d['frames']; sc=d['scene']; n=len(fr); cols=5; rows=(n+cols-1)//cols
fig,ax=plt.subplots(rows,cols,figsize=(3.3*cols,5.2*rows)); ax=np.array(ax).reshape(-1)
for a,f in zip(ax,fr):
    p=np.array(f['pts']); a.scatter(p[:,0],p[:,1],s=0.6,c='#555')
    for h in f['hands']: a.scatter(*h,c='r',s=18,zorder=5)
    for h in f['feet']: a.scatter(*h,c='b',s=18,zorder=5)
    if 'box' in sc: b=sc['box']; a.add_patch(Rectangle((b['z0'],0),b['z1']-b['z0'],b['h'],fc='#9fb4d0',ec='k',alpha=.6))
    for r in sc.get('rects',[]): a.add_patch(Rectangle((r[0],r[2]),r[1]-r[0],r[3]-r[2],fc='#9fb4d0',ec='k',alpha=.7))
    if 'ladder' in sc:
        l=sc['ladder']; a.plot([l['z'],l['z']],[0,l['top']],c='#8a6a3a',lw=3)
        for y in l['rungs']: a.plot([l['z']-0.02,l['z']+0.02],[y,y],c='#b08a50',lw=2)
        a.axvline(l['wall'],c='gray',lw=2)
    a.axhline(0,c='g',lw=1); a.set_aspect('equal'); a.set_title('t=%.2f s'%f['t'],fontsize=9)
    ys=p[:,1]; a.set_ylim(max(-0.2,ys.min()-0.3),ys.max()+0.3); a.set_xlim(float(xl[0]),float(xl[1]))
for a in ax[n:]: a.axis('off')
plt.tight_layout(); plt.savefig(dst,dpi=48)
