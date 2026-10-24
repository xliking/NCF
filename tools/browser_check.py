import base64, json, sys, time
import requests
import websocket

url = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8765/demo/'
out = sys.argv[2] if len(sys.argv) > 2 else 'shots/page.png'
wait_ms = int(sys.argv[3]) if len(sys.argv) > 3 else 3500
eval_js = sys.argv[4] if len(sys.argv) > 4 else ''
width = int(sys.argv[5]) if len(sys.argv) > 5 else 1440
height = int(sys.argv[6]) if len(sys.argv) > 6 else 1000

targets = requests.get('http://127.0.0.1:9223/json/list').json()
page = next(t for t in targets if t.get('type') == 'page' and t.get('url') == 'about:blank') if any(t.get('type') == 'page' and t.get('url') == 'about:blank' for t in targets) else next(t for t in targets if t.get('type') == 'page')
ws = websocket.create_connection(page['webSocketDebuggerUrl'], timeout=20)
next_id = 0
events = []

def cmd(method, params=None):
    global next_id
    next_id += 1
    mid = next_id
    ws.send(json.dumps({'id': mid, 'method': method, 'params': params or {}}))
    while True:
        data = json.loads(ws.recv())
        if data.get('id') == mid:
            if 'error' in data:
                raise RuntimeError(data['error'])
            return data.get('result', {})
        if data.get('method') in ('Runtime.exceptionThrown', 'Log.entryAdded', 'Runtime.consoleAPICalled'):
            events.append(data)

cmd('Runtime.enable')
cmd('Log.enable')
cmd('Page.enable')
cmd('Network.enable')
cmd('Network.setCacheDisabled', {'cacheDisabled': True})
cmd('Emulation.setDeviceMetricsOverride', {
    'width': width, 'height': height, 'deviceScaleFactor': 2, 'mobile': False
})
cmd('Page.navigate', {'url': url})
time.sleep(wait_ms / 1000.0)
if eval_js:
    try:
        result = cmd('Runtime.evaluate', {'expression': eval_js, 'returnByValue': True, 'awaitPromise': True})
        print('EVAL:', json.dumps(result.get('result', {}), ensure_ascii=False)[:4000])
    except Exception as e:
        print('EVAL_ERROR:', e)
time.sleep(0.4)
shot = cmd('Page.captureScreenshot', {'format': 'png', 'captureBeyondViewport': False, 'fromSurface': True})
with open(out, 'wb') as f:
    f.write(base64.b64decode(shot['data']))
print('SHOT:', out)

for event in events:
    method = event.get('method')
    params = event.get('params', {})
    if method == 'Runtime.exceptionThrown':
        detail = params.get('exceptionDetails', {})
        print('EXCEPTION:', json.dumps(detail, ensure_ascii=False)[:3000])
    elif method == 'Log.entryAdded':
        entry = params.get('entry', {})
        if entry.get('level') in ('error', 'warning'):
            print('LOG', entry.get('level').upper() + ':', entry.get('text'))
    elif method == 'Runtime.consoleAPICalled':
        if params.get('type') in ('error', 'warning'):
            args = [a.get('value') or a.get('description') or '' for a in params.get('args', [])]
            print('CONSOLE', params.get('type').upper() + ':', ' '.join(str(a) for a in args)[:2000])
ws.close()
