import os
import pathlib,hashlib,sys
from PIL import ImageOps

def classify(pic):
    base=pathlib.Path(os.environ['DOMUS_OPEN_VISION_DIR']).resolve(strict=True)
    weights=(base/'mobile.onnx').read_bytes()
    labels=(base/'labels.txt').read_bytes()
    if (hashlib.sha256(weights).hexdigest() != os.environ['DOMUS_OPEN_WEIGHTS_SHA256'] or
        hashlib.sha256(labels).hexdigest() != os.environ['DOMUS_OPEN_LABELS_SHA256']):
        raise ValueError('model integrity')
    import numpy as np
    import onnxruntime as ort
    options=ort.SessionOptions()
    options.intra_op_num_threads=2
    model=ort.InferenceSession(weights,options,providers=['CPUExecutionProvider'])
    rgb=np.asarray(ImageOps.fit(pic,(224,224)),dtype=np.float32)/255
    x=((rgb-[.485,.456,.406])/[.229,.224,.225]).transpose(2,0,1)[None].astype('float32')
    logits=model.run(None,{model.get_inputs()[0].name:x})[0][0]
    scores=np.exp(logits-logits.max())
    scores/=scores.sum()
    i=int(scores.argmax())
    name=labels.decode().splitlines()[i]
    result={'vision':True,'confidence':round(float(scores[i]),3),'classes':[]}
    if scores[i]<.30:return result
    scenes={'alp':'雪山','cliff':'悬崖','coral reef':'珊瑚礁','geyser':'温泉','lakeside':'湖畔','promontory':'海岸','sandbar':'沙洲','seashore':'海边','valley':'山谷','volcano':'火山','church':'教堂','palace':'宫殿','monastery':'寺院','castle':'城堡','library':'图书馆','restaurant':'餐厅','bookshop':'书店','greenhouse':'温室','boathouse':'船屋'}
    tags=[name]
    if name in scenes:tags+=['风景',scenes[name]]
    elif 151<=i<=268:tags+=['狗','宠物']
    elif 281<=i<=285:tags+=['猫','宠物']
    elif i<=397:tags+=['动物']
    elif 924<=i<=969:tags+=['食物']
    elif name in ['sports car','minivan','cab','convertible','jeep','limousine','racer']:tags+=['汽车']
    result['classes']=tags
    return result
