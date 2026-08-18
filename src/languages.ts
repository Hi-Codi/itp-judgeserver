export interface LanguageDef {
  /** 使用哪个判题镜像 */
  image: string
  /** 源文件名 */
  file: string
  /** 编译命令（在挂载到 /sandbox 的工作目录执行）；null 表示无需编译 */
  compileCmd: string | null
  /** 运行命令（在 /sandbox 执行） */
  runCmd: string
}

export const languages: Record<string, LanguageDef> = {
  cpp: {
    image: 'hicodi-judge',
    file: 'main.cpp',
    compileCmd: 'g++ -O2 -std=c++14 -o main main.cpp',
    runCmd: './main'
  },
  python: {
    image: 'hicodi-judge',
    file: 'main.py',
    compileCmd: null,
    runCmd: 'python3 main.py'
  },
  java: {
    image: 'hicodi-judge',
    file: 'Main.java',
    compileCmd: 'javac Main.java',
    runCmd: 'java Main'
  },
  go: {
    image: 'hicodi-judge',
    file: 'main.go',
    compileCmd: 'go build -o main main.go',
    runCmd: './main'
  },
  rust: {
    image: 'hicodi-judge',
    file: 'main.rs',
    compileCmd: 'rustc -O -o main main.rs',
    runCmd: './main'
  },
  pascal: {
    image: 'hicodi-judge',
    file: 'main.pas',
    compileCmd: 'fpc -O2 main.pas -omain',
    runCmd: './main'
  }
}

export function getLanguage(lang: string): LanguageDef | undefined {
  return languages[lang]
}
