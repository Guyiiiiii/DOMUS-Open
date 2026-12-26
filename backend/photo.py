import sys,json,datetime,base64,io,os
from PIL import Image,ImageOps
Image.MAX_IMAGE_PIXELS=40000000
stream=sys.argv[1]=='--stdin'
source=sys.argv[1]
if stream:
    raw=sys.stdin.buffer.read(16*1024**2+1)
    if not 0<len(raw)<=16*1024**2:
        raise ValueError('image size')
    source=io.BytesIO(raw)
with Image.open(source) as im:
    if im.format not in ('JPEG','PNG','WEBP','GIF','BMP') or im.width*im.height>40000000:
        raise ValueError('unsupported')
    exif=im.getexif()
    meta={'width':im.width,'height':im.height,'tags':[im.format]}
    try:
        date=exif.get_ifd(34665).get(36867) or exif.get(306)
        meta['taken']=datetime.datetime.strptime(date,'%Y:%m:%d %H:%M:%S').isoformat()
    except Exception: pass
    pic=ImageOps.exif_transpose(im).convert('RGB')
    meta['tags'].append('横图' if pic.width>pic.height else '竖图' if pic.height>pic.width else '方图')
    pic.info.clear()
    meta.update({'width':pic.width,'height':pic.height,'subjects':[],'vision':False})
    pic.thumbnail((640,640))
    if stream:
        preview=io.BytesIO()
        pic.save(preview,format='JPEG',quality=82)
        meta['preview']='data:image/jpeg;base64,'+base64.b64encode(preview.getvalue()).decode('ascii')
    else:
        pic.save(sys.argv[2],format='JPEG',quality=82)
        if len(sys.argv)>3:
            tile=pic.copy()
            tile.thumbnail((320,320))
            tile.save(sys.argv[3],format='JPEG',quality=78)
            meta['gridReady']=True
    if os.getenv('DOMUS_OPEN_VISION_DIR'):
        try:
            import pathlib
            sys.path.insert(0,str(pathlib.Path(__file__).resolve().parent))
            from classify import classify
            prediction=classify(pic)
            meta['subjects']=prediction.pop('classes')
            meta['tags']+=meta['subjects']
            meta.update(prediction)
        except Exception: meta['vision']=False
    print(json.dumps(meta))
