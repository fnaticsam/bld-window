import { createHash } from 'node:crypto'

const keptOpenForSeconds = 75
const shortHash = (name: string) => createHash('sha256').update(name).digest('hex').slice(0, 8)

export const sshReadOptions = (host: string, usersPrivateFolder = process.env.XDG_RUNTIME_DIR) =>
  [
    'BatchMode=yes',
    'StrictHostKeyChecking=yes',
    'ConnectTimeout=4',
    'ConnectionAttempts=1',
    'ClearAllForwardings=yes',
    'RequestTTY=no',
    'ForwardAgent=no',
    'ForwardX11=no',
    'GSSAPIDelegateCredentials=no',
    'PermitLocalCommand=no',
    'RemoteCommand=none',
    ...(usersPrivateFolder
      ? [
          'ControlMaster=auto',
          `ControlPath=${usersPrivateFolder}/ultimate-2-${shortHash(host)}-%C`,
          `ControlPersist=${keptOpenForSeconds}`,
          'ServerAliveInterval=4',
          'ServerAliveCountMax=2',
        ]
      : ['ControlMaster=no', 'ControlPath=none']),
  ].flatMap((option) => ['-o', option])
