# Bakes a LINZ seafloor survey (here the Tairāwhiti / Gisborne 2 m Depth Model, 2022, LDS layer 119145, CC BY 4.0) into
# Topo50-sheet COGs under surveys/, laid out as LINZ's coastal LiDAR is. Expects nztm.npy: the survey reprojected to NZTM
# at 2 m (rasterio.warp.reproject, bilinear). Usage: python3 bake-survey.py [rounding in m]
import numpy as np, rasterio, json, os, sys
from rasterio.transform import from_origin
d=np.load('nztm.npy'); l,t=2026944.0,5720384.0
OFF=-1.392  # chart datum (LAT) at Gisborne is 4.091 m below GB 01, which is 2.699 m NZVD2016
d=d+OFF
q=float(sys.argv[1]) if len(sys.argv)>1 else 0.1
d=np.where(np.isfinite(d), np.round(d/q)*q, -9999).astype(np.float32)
out='out'; os.makedirs(out,exist_ok=True)
LET='ABCDEFGHJKLMNPQRSTUVWXYZ'; ROW0=LET.index('B')*24+LET.index('G')
items=[]
for col in (43,44):
  for row in (ROW0,ROW0+1):
    L=2020000+(col-43)*24000; T=5730000-(row-ROW0)*36000
    W,H=12000,18000
    a=np.full((H,W),-9999,np.float32)
    # overlap of data grid with sheet
    x0=max(L,l); x1=min(L+24000,l+d.shape[1]*2); y1=min(T,t); y0=max(T-36000,t-d.shape[0]*2)
    if x0>=x1 or y0>=y1: continue
    a[int((T-y1)/2):int((T-y0)/2), int((x0-L)/2):int((x1-L)/2)] = d[int((t-y1)/2):int((t-y0)/2), int((x0-l)/2):int((x1-l)/2)]
    if not (a>-500).any(): continue
    name=LET[row//24]+LET[row%24]+'%02d'%col
    tmp=f'/tmp/gis/{name}_plain.tif'
    with rasterio.open(tmp,'w',driver='GTiff',width=W,height=H,count=1,dtype='float32',crs='EPSG:2193',transform=from_origin(L,T,2,2),nodata=-9999,tiled=True,blockxsize=512,blockysize=512,compress='deflate',predictor=3) as o: o.write(a,1)
    import rasterio.shutil; rasterio.shutil.copy(tmp, f'{out}/{name}.tiff', driver='COG', compress='DEFLATE', predictor='FLOATING_POINT', level=9, blocksize=512, overview_resampling='AVERAGE', overviews='IGNORE_EXISTING', num_threads=2)
    items.append(name); print(name, os.path.getsize(f'{out}/{name}.tiff')/1e6,'MB')
json.dump({'links':[{'rel':'item','href':'./'+n+'.json'} for n in items]},open(out+'/collection.json','w'))
