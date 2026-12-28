# holdem

브라우저로 하는 텍사스 홀덤. 2~8명, 가짜 칩. 서버 없이 방장의 브라우저가 게임을 진행한다.

- `poker.js` 규칙, `room.js` 방 진행, `net.js` 브라우저끼리 연결(PeerJS), `index.html` 화면
- 검사: `npm test`
- 배포: `main`에 올리면 GitHub Pages에 반영된다.

방장이 나가면 방이 없어진다. 방장의 브라우저는 모두의 패를 알고 있으니 믿는 사람끼리만 한다.
