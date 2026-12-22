# 말하는 질문자

내용을 입력하면 실사형 3D 질문자가 눈과 입을 움직이며 말하고, 목소리를 파일로 저장하는 웹 앱입니다.
진행자와 주고받는 것처럼 보이도록 대본을 줄 단위로, 시간 간격을 두고 말합니다.

- 얼굴 선택(남성 1, 여성 3), 감정 8가지, 손들기 등 동작, 포인터를 따라가는 시선
- 대본: 한 줄이 한 번의 말. 줄 끝 `[8]`은 그 줄 뒤 8초 대기, 줄 앞 `(기쁨)`은 그 줄만 감정 변경, `[3]`만 쓴 줄은 말없이 대기
- 넘김: 시간 간격 자동 또는 스페이스·다음 버튼으로 수동
- 목소리: 브라우저 안에서 합성(처음 한 번 약 251MB 모델을 내려받아 기기에 보관), 간격을 포함한 WAV 저장
- 빠른 음성: 기기 내장 음성으로 바로 말하기(저장 불가)

서버 없이 정적 파일만으로 동작합니다. 로컬에서는 `python -m http.server` 로 열 수 있습니다.

## 사용한 오픈 소스

- [TalkingHead](https://github.com/met4citizen/TalkingHead) (MIT) — 3D 아바타의 립싱크·시선·표정. `lib/talkinghead/`
- [three.js](https://github.com/mrdoob/three.js) (MIT)
- [Supertonic 2](https://github.com/supertone-oss-archive/supertonic) — 예제 코드 MIT, 모델 가중치 OpenRAIL-M. `supertonic.js`는 web 예제를 줄여 옮긴 것
- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (MIT)

한국어 입모양 변환(`ko-visemes.js`)은 이 프로젝트에서 새로 만들었습니다.

## 아바타

`avatars/`의 파일은 TalkingHead 저장소의 예시 아바타입니다.

- `avatarsdk.glb` — AvatarSDK로 제작, 비상업적 용도
- `avaturn.glb` — Avaturn으로 제작, 비상업적 용도
- `brunette.glb` — Ready Player Me로 제작, CC BY-NC 4.0
- `mpfb.glb` — MPFB(MakeHuman)로 제작, CC0

수업 등 비상업적 용도로만 사용하세요.
