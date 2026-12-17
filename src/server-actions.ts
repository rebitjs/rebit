import { development } from './development.js'
import { current } from './lifecycle.js'
import { printTag, scriptNonce, type DocumentOptions } from './server-html.js'
import type { Props } from './jsx-runtime.js'

// Capture the submitter and the user's values at submit time. Never intercept
// a URL action, including a submitter overriding its form with a URL.
const capture = `(function(d){
  var key=Symbol.for('rebit.submissions');
  if(d[key])return;
  var queues=d[key]=new WeakMap();
  d.addEventListener('submit',function(e){
    if(e.defaultPrevented)return;
    var f=e.target,b=e.submitter;
    var target=b&&(b.hasAttribute('formaction')||b.hasAttribute('data-rebit-action'))?b:f;
    if(!target.hasAttribute('data-rebit-action'))return;
    e.preventDefault();
    var q=queues.get(f);
    if(!q)queues.set(f,q=[]);
    q.push([b,new FormData(f,target===f?b:undefined)]);
  });
})(document);`

export class ServerActions {
  private serial = 0
  private replay = false
  constructor(private options: DocumentOptions) {}
  encode(type: string, props: Props) {
    const form = type === 'form'
    const action = form ? props.action : props.formAction
    if (development) {
      const stack = '\n    at ' + type + (current?.name ? '\n    at ' + current.name : '')
      if (form && (props.encType != null || props.method != null))
        console.error('Cannot specify a encType or method for a form that specifies a function as the action. React provides those automatically. They will get overridden.' + stack)
      if (!form && props.formTarget != null)
        console.error('Cannot specify a formTarget for a button that specifies a function as a formAction. The function will always be executed in the same window.' + stack)
    }
    let fields = ''
    const attrs = { ...props }
    const custom = action.$$FORM_ACTION?.((this.options.identifierPrefix ?? '') + this.serial++ + '_')
    if (!custom) {
      if (form) {
        delete attrs.encType
        delete attrs.method
        delete attrs.target
      } else {
        delete attrs.formEncType
        delete attrs.formMethod
        delete attrs.formTarget
        delete attrs.name
      }
      this.replay = true
      attrs['data-rebit-action'] = ''
    } else {
      const field = (name: string, value: string) => {
        fields += printTag('input', { type: 'hidden', name, value, 'data-rebit-field': '' })
      }
      if (form) {
        attrs.action = custom.action
        attrs.method = custom.method
        attrs.encType = custom.encType
        attrs.target = custom.target
        if (custom.name != null) field(custom.name, '')
      } else {
        attrs.formAction = custom.action
        attrs.formMethod = custom.method
        attrs.formEncType = custom.encType
        attrs.formTarget = custom.target
        attrs.name = custom.name
      }
      custom.data?.forEach((value: FormDataEntryValue, name: string) => {
        if (typeof value !== 'string') throw Error('A form action cannot serialize files into HTML.')
        field(name, value)
      })
    }
    return { attrs, fields }
  }
  script() {
    return this.replay ? printTag('script', { nonce: scriptNonce(this.options), children: capture }) : ''
  }
}
