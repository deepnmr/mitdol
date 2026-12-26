# 상류 pi 변경 받기

`UPSTREAM.json`에 상류 주소, 고정 커밋, 날짜, 원격 이름을 기록한다.
고정 커밋은 현재 가지의 조상이어야 한다. `upstream`의 push 주소는 막아 둔다.

```sh
git merge-base --is-ancestor "$(node -p 'JSON.parse(require("fs").readFileSync("UPSTREAM.json")).commit')" HEAD
git remote get-url --push upstream
node scripts/upstream-surface.mjs --json
```

고정 커밋에 있던 파일만 수정량에 넣는다. 파일 40개, 추가와 삭제 합계 1,500줄이 상한이다.
작업 폴더의 미커밋 변경도 센다. 새 파일, 루트 lock 파일, 생성된 패키지 이름 필드는 뺀다.
상류 파일을 작게 고쳐야 다음 변경을 합칠 때 충돌을 줄일 수 있다.
상한을 넘으면 새 기능을 새 파일로 옮기고 원본에는 호출만 남긴다. 검사를 다시 실행한다.
숫자를 올리거나 일반 코드를 제외 목록에 넣어서 통과시키지 않는다.

```sh
node scripts/upstream-sync.mjs --dry-run
node scripts/upstream-sync.mjs --dry-run --fetch
node scripts/upstream-sync.mjs --rehearse 300
node scripts/upstream-sync.mjs --rehearse 300 --check
node scripts/upstream-sync.mjs --merge
```

dry-run은 로컬 상류 이력에서 새 커밋 수와 겹치는 원본 파일을 출력한다.
`--fetch`를 붙인 경우에만 원격을 읽는다.
예행은 고정 커밋의 첫 부모 300개 전에서 임시 작업 폴더를 만든다.
현재 가지의 커밋된 변경을 3방향 패치로 얹고 고정 커밋을 합친다.
미커밋 변경은 예행 대상이 아니므로 먼저 정식 검토와 커밋을 마친다.
옛 기반에 패치가 맞지 않는 원본 파일은 `base-skew`로 따로 출력한다.
이 파일은 예행 패치에서 제외되므로 충돌 0만으로 전체 변경의 검증이 끝나지 않는다.
충돌 파일 수와 목록을 확인한다. 임시 작업 폴더와 가지는 성공 여부와 관계없이 지운다.
`--check`는 주 작업 폴더의 node_modules를 연결하고 실험실 iso.sh로 검사를 실행한다.
패키지별 node_modules도 연결하고 무시된 생성 입력을 복사한다. dist와 target은 복사하지 않는다.
패치 전 기반 검사 결과는 `base-check`, 고정 커밋 병합 뒤 결과는 `merged-check`로 출력한다.
최종 성공은 충돌 0개와 병합 뒤 검사 종료 코드 0을 모두 요구한다.
참조 폴더는 `ENGINE_REF_DIR`로 지정한다. 그 안에는 `senpi/`, `omo/`가 있다.
격리 실행기는 `ENGINE_ISO_WRAPPER`로 지정하거나 참조 폴더의 부모에 있는 `iso.sh`를 쓴다.
Linux 에서는 bubblewrap(`bwrap`)으로 가둔다. 호스트는 읽기 전용으로 보이고, `/run`·`/var/run`·`/tmp` 는 빈 개인 폴더로 바뀌어 그 안의 소켓(사용자 세션 버스, 사용자 서비스 관리자, 컨테이너 데몬, 에이전트)이 보이지 않으며 그 변수도 지워진다. 홈 폴더처럼 그 밖의 곳에 있는 소켓은 시작 직전에 `/proc/net/unix` 에서 읽어 하나씩 가린다. 시작한 뒤에 생긴 소켓과 다른 네트워크 이름 공간에서 연 소켓은 가려지지 않는다. 2026-12-26 에 Ubuntu 24.04(bubblewrap 0.9.0)에서 시험했으나, 소켓을 하나씩 가리는 부분과 터미널 장치 확인은 그 뒤에 더한 것이라 Linux 에서 아직 돌려 보지 않았다. 실행 직전의 확인(바깥 쓰기, 네트워크, 자격 증명 폴더 읽기, 세션 소켓 연결)이 하나라도 통과하지 못하거나 `bwrap` 이 없으면 가둔 실행은 거절되고, `--unconfined` 를 직접 준 때만 경고와 함께 실행된다. 다른 배포판과 커널 설정에서는 시험하지 않았다.
가둔 실행은 제어 터미널이 없는 새 세션에서 돌고 출력은 파이프로만 전달되며, macOS 프로필은 터미널 장치(`/dev/tty`, `/dev/ttys*`, `/dev/pty*`, `/dev/ptmx` 등) 열기도 거절한다. 그래서 어느 터미널에서 시작해도 가둔 코드는 그 터미널 장치를 열 수 없고, 실행기가 멈추거나 죽으면 프로세스 그룹 전체가 함께 끝난다.
macOS 프로필은 기본 허용(`allow default`)에 거절 목록을 더한 것이라 목록이 모든 경로를 빠짐없이 막는다는 뜻은 아니다. 환경설정 쓰기(`user-preference-write`)도 거절하고 읽기는 허용한다.
검사 출력의 제어 문자와 보이지 않는 문자는 줄바꿈과 탭만 빼고 `\u{1b}` 같은 표기로 바꿔 보여 주며, 원본 바이트는 `--raw-log <경로>` 를 준 때만 새 파일 `<경로>.base` 와 `<경로>.merged`(소유자 전용, 이미 있으면 거절)에 남긴다.
캐시는 저장소의 `node_modules/.cache/engine-scripts/`에 둔다. 예행 폴더는 `TMPDIR` 아래에 만든다.
중복 검사는 `--senpi <폴더>`도 받는다. 참조 폴더가 없으면 종료 코드 2를 낸다.
40자 이상인 적격 줄 가운데 상류 pi에는 없고 참조에 있는 줄이 3줄 이상 연속하면 실패한다.
연속 여부는 적격 줄 사이에서 센다. 한두 줄 일치는 검토 목록에만 출력한다.
금지 폴더 검사는 참조 폴더가 없으면 저장소만 검사한다.

`--merge`는 실제 명령만 출력한다. 검토 뒤 출력한 fetch, `merge --no-ff`, 격리 검사, 시험 순서로 직접 실행한다.
합친 뒤 고정점을 갱신한다면 `UPSTREAM.json`과 `NOTICE`의 커밋을 함께 바꾸고 아래 검사를 실행한다.

```sh
node scripts/license-check.mjs
node scripts/license-check.mjs --tarball /path/to/package.tgz
node scripts/senpi-overlap.mjs
node scripts/forbidden-dirs.mjs
```
