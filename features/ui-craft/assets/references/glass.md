# 按需使用玻璃材质

背景的颜色和形状会显著影响毛玻璃观感。大块柔和形状是便于控制的起点；纯色背景也可以用于克制的半透明表面，并不因此成为错误设计。先在实际背景上看文字和控件，再决定模糊、填充和高光的强度。

## 可调整的起点

先提供不依赖滤镜的表面色，再按浏览器能力增强。数值是示例，需根据明暗主题、背景变化和设备性能调整：

```css
.glass {
  color: #18221e;
  background: #f4f5f2; /* 不支持 backdrop-filter 时仍可读 */
  box-shadow: 0 6px 24px rgb(0 0 0 / 10%);
}

@supports (backdrop-filter: blur(1px)) {
  .glass {
    background: rgb(255 255 255 / 78%);
    backdrop-filter: blur(20px) saturate(140%);
    box-shadow:
      inset 0 1px 0 rgb(255 255 255 / 24%),
      0 6px 24px rgb(0 0 0 / 10%);
  }
}

@media (prefers-color-scheme: dark) {
  .glass {
    color: #edf0ec;
    background: #202722;
  }
  @supports (backdrop-filter: blur(1px)) {
    .glass { background: rgb(24 32 27 / 88%); }
  }
}
```

如果项目用手动主题切换，改用项目的主题作用域，避免和系统主题冲突。必要的边界和焦点单独设计，不依赖装饰性高光来表示状态。

`blur()` 与 `saturate()` 同属滤镜函数，应写在同一条 `backdrop-filter` 声明里。`saturate: 170%` 是无效的独立 CSS 属性。饱和度并非必须提高，背景本已鲜艳时可以保持或降低。

## 透明度要正确解读

`#fff8` 是四位 `#RGBA` 写法，展开为 `#ffffff88`。Alpha 为 `0x88 / 255`，约 **53.3% 不透明度**，不是 8%。若需要 8% 不透明的白色，使用 `rgb(255 255 255 / 8%)` 或接近的 `#ffffff14`。为了便于维护，示例优先使用带百分比的 `rgb()`。

## 降级、性能和折射

- 在最亮、最暗和滚动经过的实际背景上检查可读性；必要时加大填充不透明度，或将展开菜单改成实色表面。
- 没有模糊支持时仍应有可读表面。浏览器支持滤镜不等于任何半透明参数都可读。
- 大面积固定模糊可能增加合成开销，应在目标设备上检查滚动性能。
- SVG 位移滤镜可用于实验性的折射，但噪声加 `feDisplacementMap` 会扭曲整个输入，不能直接称为“仅边缘的真实折射”。边缘效果还需要合适的位移图或蒙版。只有在目标浏览器实测有效、内容清晰且有降级方案时才使用；普通玻璃导航无需此效果。

参考：[十六进制颜色与 alpha](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/hex-color)、[CSS 颜色规范](https://drafts.csswg.org/css-color-4/#hex-notation)、[控件和状态对比度](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)。
