# 신광전승 통합 편집실 (pyle-studio)

게임 「신광전승」의 자료를 보고 고치는 웹 편집실입니다.
이 저장소에는 **편집실 프로그램만** 있습니다. 게임 자료(스토리, 그림, 수치)는 비공개 저장소 `jamggureogi/pyle_claude`에 있고,
편집실은 사용자가 입력한 GitHub 토큰으로 그 저장소를 읽고 씁니다. 토큰은 브라우저(localStorage)에만 저장됩니다.

- 사이트: https://jamggureogi.github.io/pyle-studio/
- 빌드 과정 없음: 순수 HTML/CSS/JavaScript(ES 모듈)
- 로컬 테스트: `python3 tools/devserver.py <게임자료 폴더 사본>` → http://localhost:8765/?local

## 룸 구성 (12/9 정리)
- 주 메뉴: 요청함 · 보고(결정+확인 합침) · 스토리 · 자료실 링크
- 자료실(`#/library`): 홈·시나리오·시스템·캐릭터·그림·작가 제안·맵·UI·코덱스. 눌러야 그 룸의 자료를 불러옴. 코덱스는 `#/codex`로 그대로 열림.
- 보고 룸은 `data/decisions.json`(결정)과 `data/review.json`(확인)을 한 화면에 보이고, 저장은 각자 원래 파일에 함. 2주 지난 끝난 항목은 `data/_archive/`로 옮겨져 안 보임.
