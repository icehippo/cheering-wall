# Cheering Wall 🧁

실시간 응원 메시지 벽 + POP 게임. Express + Socket.io.

## Local

```bash
npm install
node server.js
# http://localhost:3000        (입력)
# http://localhost:3000/display (대형 화면)
```

## Render 배포

1. GitHub repo 생성 + 푸시
2. https://render.com → New + → Web Service → repo 선택
3. 자동 감지된 설정 그대로 Create Web Service
4. 3~5분 후 https://cheering-wall-XXXX.onrender.com 발급

`render.yaml`이 있으면 build/start 자동 설정됨.

### 무료 플랜 주의
- 15분 무활동 시 sleep → 첫 접속 30초 지연
- 디스크 휘발성 → 재배포 시 `uploads/` 초기화

행사 직전 한 번 접속해서 깨워 두면 OK. 영구 운영은 Starter ($7/월) 권장.
