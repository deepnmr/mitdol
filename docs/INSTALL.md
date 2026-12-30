# 로컬 설치

Node.js 22.19 이상과 저장소의 개발 의존성이 필요하다. macOS(arm64)와 Linux(x64)는 같은 설치 묶음을 쓴다. Windows(arm64에서 확인)도 같은 묶음을 쓰며 시험판이다: 런처는 `bin\\mitdol.cmd`이고, 아래 예의 셸 명령은 PowerShell이나 cmd에 맞게 바꿔 쓴다. 설치 중에는 네트워크를 쓰지 않는다.

저장소 루트에서 빌드한다. 모델 자료가 준비되어 있으면 `npm run build:offline`을 쓴다.

```sh
npm run build:offline
work=$(mktemp -d)
node scripts/install/pack.mjs --out "$work/releases"
node scripts/install/install.mjs --tarball "$work/releases/mitdol-2026.12.30-3.tgz" --home "$work/example-home"
"$work/example-home/.mitdol/bin/mitdol" --version
```

묶음 이름과 명령 이름은 `brand.json`에서 읽는다. 기본 버전은 그 파일의 `version`이다. 형식은 `년.월.일-그날의 몇 번째`이고 월과 일에 0을 붙이지 않는다. 현재 값은 `2026.12.30-3`이다. 다른 판은 별도 사본에서 버전을 바꾸고 `node scripts/brand.mjs --apply`를 실행한 뒤 다시 빌드한다. `pack.mjs`는 빌드하지 않는다. 설치 잠금 파일에 적힌 실행 의존성을 로컬 `node_modules`와 빌드한 워크스페이스에서 복사한다. 필요한 파일이 없으면 실패한다. 루트의 `LICENSE`와 `NOTICE`도 묶음에 넣는다.

묶음을 만들 때 설정 스키마 다섯 개를 현재 제품 이름으로 생성하고 압축 안의 내용과 대조한다. 저장소에 있는 상류 스키마는 바꾸지 않는다.

이미 이전 판을 쓰는 HOME에서 다음 명령으로 2026.12.30-3로 올린다. 두 번째 명령은 이전 판으로 돌아갈 때만 쓴다.

```sh
~/.mitdol/bin/mitdol update --from "$work/releases/mitdol-2026.12.30-3.tgz"
~/.mitdol/bin/mitdol rollback
```

`rollback` 후에는 되돌아간 판의 업데이트 명령이 실행된다. 재활성화를 지원하는 판으로 되돌렸다면 처음과 같은 `~/.mitdol/bin/mitdol update --from "$work/releases/mitdol-2026.12.30-3.tgz"` 명령을 다시 실행한다.

**아래 절차는 0.1.0 또는 0.1.1로 되돌린 경우에만 필요하다.** 두 구판의 갱신 도구는 남아 있는 판을 다시 활성화하지 못하고 `already exists`로 중단한다. 저장된 판의 실행 파일을 직접 실행하지 않는다. 앞에서 사용한 묶음의 출처와 무결성을 확인한 뒤 별도의 비공개 폴더에 풀어 그 묶음의 업데이트 명령을 쓴다.

```sh
archive="$work/releases/mitdol-2026.12.30-3.tgz"
fresh=$(mktemp -d) &&
  tar -xzf "$archive" --no-same-permissions --no-same-owner -C "$fresh" &&
  node "$fresh/package/dist/bundle/cli.js" update --from "$archive"
```

묶음의 버전 검사에 통과하고 저장된 폴더의 파일 목록, 내용, 권한과 실행 명령 링크가 새로 푼 판과 일치해야 한다. 예전 설치가 만든 알려진 형식의 Node `.compile-cache`는 읽어 실행하지 않고 검사한 뒤 지운다. 다른 링크나 추가 파일은 거부한다. 현재 판을 다시 설치할 수는 없다. 다시 활성화한 뒤에도 `rollback`으로 한 번 되돌릴 수 있다.

`work`는 `mktemp -d`가 만든 비공개 폴더다. 다른 사용자가 쓸 수 있는 폴더에 둔 설치 묶음은 사용하지 않는다.
설치 프로그램은 임시 폴더에 복사한 묶음 하나로 목록 확인과 압축 풀기를 한다. 복사 전에 출처를 직접 확인한다.
자기 소유의 비공개 HOME에서 직접 설치한다. 다른 사용자가 쓸 수 있는 HOME에 관리자로 설치하지 않는다.
업데이트와 되돌리기는 절대 경로 HOME이 필요하다. 직접 지정한 `--home`은 상대 경로도 쓸 수 있다.

설치 파일은 `<HOME>/.mitdol/releases/<묶음 버전>/`에 있다. 기본 설치는 `releases/2026.12.30-3/`을 쓴다. 설치 전에 실행한 `--version`도 묶음 버전과 같아야 한다. `current-version`은 현재 판을 가리킨다. `previous-version`은 마지막 업데이트 직전 판을 기록한다. 되돌리기는 그 기록을 한 번 소비한다. 다시 되돌리면 오류로 끝난다. 예전 판 폴더는 남는다.

새 묶음은 `staging/`에서 풀고 버전을 확인한다. 성공해야 현재 판을 바꾼다. 실패하면 임시 폴더를 지운다. 설정과 세션은 설치, 업데이트, 되돌리기에서 건드리지 않는다. 전역 설치나 PATH 수정은 하지 않는다.

새 설치 폴더는 소유자만 접근할 수 있다(0700). 기존 폴더에서는 그룹과 다른 사용자의 쓰기 권한만 뺀다. 소유자가 다르면 중단한다. 설치 프로그램이 만든 실행 파일이 아니거나 직접 수정한 파일이면 덮어쓰지 않는다. 안내에 나온 `mv -i` 명령으로 파일을 옮긴 뒤 다시 실행한다.

## 알려진 한계

- `update --from`은 저장된 판을 꾸러미와 비교하지만 `rollback`은 비교하지 않는다. 이전 판의 실행 파일을 바꾸고 파일을 추가한 뒤에도 되돌리기가 성공해 바뀐 코드가 실행됐다.
- 소스 저장소에서 외부 검사를 실행할 때 감독자는 250ms 간격으로 자손의 PID와 시작 시각을 기록한다. 두 관측 사이에 별도 세션으로 옮겨 부모와의 연결이 끊긴 프로세스는 놓칠 수 있다.
- 시작 시각은 초 단위다. 같은 초에 PID가 재사용되고 부모와 그룹까지 같으면 다른 프로세스를 구별하지 못한다. 마지막 조회와 신호 전송 사이에도 대상이 바뀔 수 있다. 종료 시 첫 조회가 세 번 모두 실패하면 감독자 그룹만 종료하므로 다른 그룹의 자손은 남을 수 있다.
- 부모 번호 1은 여러 고아 프로세스가 공유하므로 신원 확인에 쓰지 않는다. 고아가 된 뒤 그룹까지 바꾼 자손이나 감독자가 한 번 제외한 PID를 다시 쓴 자손은 정리되지 않고 남을 수 있다.

## 제거

실행 파일만 지우려면 해당 HOME의 `.mitdol/bin`, `.mitdol/releases`, `.mitdol/staging`, `.mitdol/current-version`, `.mitdol/previous-version`을 지운다. 설정과 세션도 없애려면 보관할 자료를 옮긴 뒤 `.mitdol` 전체를 지운다.
